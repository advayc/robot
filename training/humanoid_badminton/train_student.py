"""GPU-capable teacher distillation with a physical, independent release gate.

This intentionally does not import PyTorch or allocate CUDA until a completed,
model-matching teacher report passes the per-stage independent threshold.
The student receives actual observed flight features at 50 Hz before a
committed stroke. Every eval uses real MuJoCo, never a reported training score
or synthetic trajectory. No learned gait or rally is implied by this stage.
"""
from __future__ import annotations
import argparse
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import time
import numpy as np
from .teacher import ACTION_DIM, OBS_FEATURES, PhysicalReturnTeacher, clipped, features, make_context
from .env import digest

BANDS=('narrow','medium','broad')

def bands_through(stage):
    return BANDS[:BANDS.index(stage)+1]

def valid_return(row):
    r=row['best']['result']
    return bool(r['score'] and r['recovered'] and r['valid'] and r['active'])

def band(row):
    return row['context']['name'].split('-')[-2]

def audit_teacher(raw,stage,min_gate=8,min_rate=.75):
    if raw.get('schemaVersion')!=1 or not raw.get('completed') or raw.get('modelSha256')!=digest():
        raise ValueError('A complete report for the exact physical model is required')
    settings=raw['settings']
    if settings['train_seed']==settings['gate_seed']:raise ValueError('Independent teacher gate seed required')
    if len(raw['train'])!=settings['train'] or len(raw['teacherGate'])!=settings['gate']:
        raise ValueError('Incomplete teacher rollout bank')
    def valid_context(row):
        c=row['context']
        return [*map(float,c['position']),*map(float,c['velocity'])]
    train_keys={tuple(valid_context(row)) for row in raw['train']}
    gate_keys={tuple(valid_context(row)) for row in raw['teacherGate']}
    if len(train_keys)!=len(raw['train']) or len(gate_keys)!=len(raw['teacherGate']) or train_keys&gate_keys:
        raise ValueError('Duplicate or overlapping measured contexts')
    audits={}
    for key in bands_through(stage):
        data=[x for x in raw['teacherGate'] if band(x)==key]
        qualified=sum(valid_return(x) for x in data)
        audits[key]={'trials':len(data),'qualified':qualified,'rate':qualified/max(1,len(data))}
        if len(data)<min_gate or qualified/len(data)<min_rate:
            raise ValueError(f'Physical teacher gate failed for {key}: {qualified}/{len(data)}; need {min_gate}+ independent trials and {min_rate:.0%}')
    train=[x for x in raw['train'] if band(x) in bands_through(stage) and valid_return(x)]
    if len(train)<16:raise ValueError('At least 16 physically qualified training contexts required')
    return train,audits

def make_dataset(rows):
    X=[];Y=[]
    for row in rows:
        c=row['context'];a=clipped(row['best']['action'])
        X.append(features(c['position'],c['velocity']))
        Y.append(a)
    return np.array(X,dtype=np.float32),np.array(Y,dtype=np.float32)

def train(args,raw):
    rows,gates=audit_teacher(raw,args.stage)
    if args.eval_seed in (raw['settings']['train_seed'],raw['settings']['gate_seed']):raise ValueError('Evaluation seed must be new')
    # Gate completed before torch import/device setup.
    import torch
    if args.device=='cuda' and not torch.cuda.is_available():raise RuntimeError('CUDA explicitly requested but unavailable; refusing silent CPU fallback')
    torch.manual_seed(args.seed)
    if args.device=='cuda':torch.cuda.manual_seed_all(args.seed)
    dev=torch.device(args.device)
    x,y=make_dataset(rows)
    xm=x.mean(axis=0);xs=np.maximum(x.std(axis=0),.08)
    ym=y.mean(axis=0);ys=np.maximum(y.std(axis=0),.025)
    tx=torch.tensor((x-xm)/xs,device=dev);ty=torch.tensor((y-ym)/ys,device=dev)
    model=torch.nn.Sequential(torch.nn.Linear(OBS_FEATURES,64),torch.nn.Tanh(),torch.nn.Linear(64,64),torch.nn.Tanh(),torch.nn.Linear(64,ACTION_DIM)).to(dev)
    optimizer=torch.optim.AdamW(model.parameters(),lr=8e-4,weight_decay=1e-4)
    losses=[];start=time.monotonic()
    for epoch in range(args.epochs):
        order=torch.randperm(len(tx),device=dev)
        model.train()
        for idx in order.split(32):
            predict=model(tx[idx])
            loss=torch.nn.functional.smooth_l1_loss(predict,ty[idx])
            optimizer.zero_grad(set_to_none=True);loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),2.)
            optimizer.step()
        if epoch in (0,args.epochs-1) or (epoch+1)%20==0:
            model.eval()
            with torch.no_grad():losses.append({'epoch':epoch+1,'trainHuber':float(torch.nn.functional.smooth_l1_loss(model(tx),ty).item())})
    if dev.type=='cuda':torch.cuda.synchronize()
    train_seconds=time.monotonic()-start
    model.eval()
    def act(position,velocity,elapsed=0.):
        z=(features(position,velocity,elapsed)-xm)/xs
        with torch.no_grad():pred=model(torch.tensor(z,device=dev)).cpu().numpy()
        return clipped(pred*ys+ym)
    teacher=PhysicalReturnTeacher()
    rng=np.random.default_rng(args.eval_seed)
    # Never fit to eval contexts. Seed must be distinct both from teacher train
    # and search-gate seeds, not rerun to pick favorable results.
    if args.eval_seed in (raw['settings']['train_seed'],raw['settings']['gate_seed']):raise ValueError('Evaluation seed must be new')
    results=[]
    for b in bands_through(args.stage):
        for i in range(args.eval_per_band):
            c=make_context(rng,i,'student-holdout',b)
            a=act(c['position'],c['velocity'])
            r=teacher.env.run(teacher.ready,c['position'],c['velocity'],a[:7],start=a[7],duration=a[8],
                        recover_start=max(1.,a[7]+a[8]+.1),feedback=act)
            results.append({'context':c,'initialAction':a.tolist(),'result':asdict(r)})
            print(c['name'],r.score,r.recovered,r.active,flush=True)
    summaries={}
    for b in bands_through(args.stage):
        rs=[r['result'] for r in results if band(r)==b]
        summaries[b]={'trials':len(rs),'legalAndRecovered':sum(r['score'] and r['recovered'] for r in rs),'active':sum(r['active'] for r in rs),'recovered':sum(r['recovered'] for r in rs)}
    qualified=all(v['legalAndRecovered']/v['trials']>=.75 and v['recovered']/v['trials']>=.95 for v in summaries.values())
    output=Path(args.output);output.mkdir(parents=True,exist_ok=True)
    # Safe numeric-only NPZ; rejected checkpoints are not public runtime
    # assets. No executable pickle or silent qualification.
    weights={k:v.detach().cpu().numpy() for k,v in model.state_dict().items()}
    weights.update({'x_mean':xm,'x_std':xs,'y_mean':ym,'y_std':ys})
    ckpt=output/('qualified-student.npz' if qualified else 'rejected-student.npz')
    np.savez_compressed(ckpt,**weights)
    report={'schemaVersion':1,'modelSha256':digest(),'stage':args.stage,'device':str(dev),'cudaDevice':torch.cuda.get_device_name(dev) if dev.type=='cuda' else None,
            'cudaVersion':torch.version.cuda if dev.type=='cuda' else None,'torchVersion':str(torch.__version__),'trainingSeconds':train_seconds,
            'teacherReportSha256':hashlib.sha256(Path(args.teacher_report).read_bytes()).hexdigest(),'teacherGate':gates,'qualifiedTrainingContexts':len(rows),
            'trainingLoss':losses,'evalSeed':args.eval_seed,'evalSummary':summaries,'results':results,
            'qualifiedNativeStudent':qualified,'browserParityVerified':False,'checkpointSha256':hashlib.sha256(ckpt.read_bytes()).hexdigest(),
            'scope':'Pre-strike measured flight feedback and physically measured standing return; no learned footwork/rally, no browser qualification.',
            'physicalBackend':'MuJoCo native CPU, model training device separately measured'}
    (output/'student-report.json').write_text(json.dumps(report,indent=2)+'\n')
    print('QUALIFIED_NATIVE',qualified,summaries,flush=True)
    return qualified

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--teacher-report',required=True);p.add_argument('--output',required=True)
    p.add_argument('--stage',choices=BANDS,default='narrow');p.add_argument('--device',choices=('cuda','cpu'),default='cuda')
    p.add_argument('--epochs',type=int,default=150);p.add_argument('--seed',type=int,default=4402);p.add_argument('--eval-seed',type=int,default=183721)
    p.add_argument('--eval-per-band',type=int,default=24)
    args=p.parse_args()
    if not 1<=args.epochs<=2000 or not 12<=args.eval_per_band<=200:raise ValueError('Bounded training/evaluation budgets required')
    if args.eval_seed==args.seed:raise ValueError('Independent random seeds required')
    raw=json.loads(Path(args.teacher_report).read_text())
    train(args,raw)
if __name__=='__main__':main()
