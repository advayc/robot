"""Learn candidate ranking from *all* physical teacher attempts.

The learned proposal is evaluated both single-pass and with a bounded exact
MuJoCo planning budget. This is a learned proposal + model-based physical
lookahead, not an end-to-end learned policy, and no browser/game claim.
Separate execution of the selected action on a cold solver verifies actual
contact, legal landing and recovery; candidate attempts and misses retained.
"""
from __future__ import annotations
import argparse,json,hashlib,time
from pathlib import Path
from dataclasses import asdict
import numpy as np
from .teacher import PhysicalReturnTeacher,features,make_context,intercept,score
from .train_student import audit_teacher

def feature(T,c,a):
    f=features(c['position'],c['velocity']);_,p,v=intercept(c['position'],c['velocity'])
    q=T.pre+(np.asarray(a[:7])-T.pre)*.72
    r,n=T._pose(q)
    # Physical kinematic feasibility and face orientation are observable
    # candidate attributes, not an observed future reward.
    return np.r_[f,a,(r-p)/.2,n,v/8].astype(np.float32)

def main():
    p=argparse.ArgumentParser();p.add_argument('--teacher-report',required=True);p.add_argument('--output',required=True)
    p.add_argument('--device',choices=('cpu','cuda'),default='cuda');p.add_argument('--stage',choices=('narrow','medium','broad'),default='narrow')
    p.add_argument('--epochs',type=int,default=100);p.add_argument('--seed',type=int,default=1941);p.add_argument('--eval-seed',type=int,default=1051921)
    p.add_argument('--eval-trials',type=int,default=24);p.add_argument('--query-budget',type=int,default=6)
    a=p.parse_args()
    if not 1<=a.epochs<=500 or not 12<=a.eval_trials<=100 or not 1<=a.query_budget<=24:raise ValueError('Bounded training and physical query budgets')
    raw=json.loads(Path(a.teacher_report).read_text());_,gate=audit_teacher(raw,a.stage)
    if a.eval_seed in (raw['settings']['train_seed'],raw['settings']['gate_seed'],a.seed):raise ValueError('Independent eval seed required')
    import torch
    if a.device=='cuda' and not torch.cuda.is_available():raise RuntimeError('CUDA requested but unavailable; refuse silent CPU fallback')
    dev=torch.device(a.device);torch.manual_seed(a.seed)
    if dev.type=='cuda':torch.cuda.manual_seed_all(a.seed)
    allowed=('narrow','medium','broad')[:('narrow','medium','broad').index(a.stage)+1]
    T=PhysicalReturnTeacher();X=[];Y=[]
    for row in raw['train']:
        c=row['context']
        if c['name'].split('-')[-2] not in allowed:continue
        for trial in row['attempts']:
            r=trial['result'];X.append(feature(T,c,trial['action']));Y.append(float(r['score'] and r['recovered'] and r['valid']))
    x=np.array(X,dtype=np.float32);y=np.array(Y,dtype=np.float32)
    if y.sum()<16 or (1-y).sum()<16:raise ValueError('Need adequate actual success and failure attempts')
    xm=x.mean(0);xs=np.maximum(x.std(0),.06)
    tx=torch.tensor((x-xm)/xs,device=dev);ty=torch.tensor(y,device=dev)
    net=torch.nn.Sequential(torch.nn.Linear(x.shape[1],48),torch.nn.Tanh(),torch.nn.Dropout(.1),torch.nn.Linear(48,32),torch.nn.Tanh(),torch.nn.Linear(32,1)).to(dev)
    opt=torch.optim.AdamW(net.parameters(),lr=8e-4,weight_decay=1e-3)
    criterion=torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(float((1-y).sum()/y.sum()),device=dev))
    losses=[];start=time.monotonic()
    for epoch in range(a.epochs):
        net.train()
        for idx in torch.randperm(len(tx),device=dev).split(48):
            loss=criterion(net(tx[idx]).squeeze(-1),ty[idx]);opt.zero_grad(set_to_none=True);loss.backward();torch.nn.utils.clip_grad_norm_(net.parameters(),2.);opt.step()
        if epoch%10==0 or epoch==a.epochs-1:
            net.eval()
            with torch.no_grad():losses.append({'epoch':epoch+1,'loss':float(criterion(net(tx).squeeze(-1),ty).item())})
    if dev.type=='cuda':torch.cuda.synchronize()
    seconds=time.monotonic()-start;net.eval()
    rng=np.random.default_rng(a.eval_seed);results=[]
    for band in allowed:
        for i in range(a.eval_trials):
            c=make_context(rng,i,'ranker-holdout',band)
            seeds=np.random.default_rng(int(rng.integers(2**31)))
            candidates=list(T.candidate_actions(c['position'],c['velocity'],seeds,24))
            f=np.stack([feature(T,c,x) for x in candidates])
            with torch.no_grad():scores=net(torch.tensor((f-xm)/xs,device=dev)).reshape(-1).cpu().numpy()
            plans={}
            for label,order in [('unlearned',list(range(len(candidates)))),('learned',np.argsort(-scores).tolist())]:
                attempts=[];best=None
                for idx in order[:a.query_budget]:
                    ac=candidates[idx];r=T.run(c['position'],c['velocity'],ac)
                    trial={'candidate':idx,'action':ac.tolist(),'actual':asdict(r),'value':float(score(r))}
                    attempts.append(trial)
                    if best is None or trial['value']>best['value']:best=trial
                    if r.score and r.recovered:break
                # Independent actual cold simulation, not re-labeling best
                # planning result as execution. Same measured incoming state.
                executed=T.run(c['position'],c['velocity'],best['action'])
                plans[label]={'attempts':attempts,'executed':asdict(executed),'selectedCandidate':best['candidate']}
            results.append({'context':c,'plans':plans})
            print(c['name'],[(k,v['executed']['score'],len(v['attempts']),v['attempts'][0]['actual']['score']) for k,v in plans.items()],flush=True)
    summary={}
    for label in ('unlearned','learned'):
        summary[label]={}
        for b in allowed:
            rs=[r['plans'][label] for r in results if r['context']['name'].split('-')[-2]==b]
            summary[label][b]={'trials':len(rs),'singlePass':sum(bool(r['attempts'][0]['actual']['score'] and r['attempts'][0]['actual']['recovered']) for r in rs),
                'legalAndRecovered':sum(bool(r['executed']['score'] and r['executed']['recovered']) for r in rs),'physicalQueries':sum(len(r['attempts']) for r in rs),
                'actualExecutionRollouts':len(rs)}
    qualified=all(summary['learned'][b]['legalAndRecovered']/summary['learned'][b]['trials']>=.75 for b in allowed)
    output=Path(a.output);output.mkdir(parents=True,exist_ok=True)
    checkpoint=output/('qualified-planning-ranker.npz' if qualified else 'rejected-planning-ranker.npz')
    np.savez_compressed(checkpoint,**{k:v.detach().cpu().numpy() for k,v in net.state_dict().items()},x_mean=xm,x_std=xs)
    report={'schemaVersion':1,'modelSha256':raw['modelSha256'],'teacherReportSha256':hashlib.sha256(Path(a.teacher_report).read_bytes()).hexdigest(),'teacherGate':gate,
            'trainingExamples':len(x),'physicalPositiveExamples':int(y.sum()),'device':str(dev),'cudaDevice':torch.cuda.get_device_name(dev) if dev.type=='cuda' else None,
            'torchVersion':str(torch.__version__),'trainingSeconds':seconds,'losses':losses,'evalSeed':a.eval_seed,'queryBudget':a.query_budget,
            'summary':summary,'results':results,'qualifiedNativePlanning':qualified,'checkpointSha256':hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
            'scope':'Learned candidate ranking with bounded actual native physical lookahead and cold execution; no live/browser speed, gait or rally qualification.'}
    (output/'ranker-report.json').write_text(json.dumps(report,indent=2)+'\n');print('FINAL',summary,qualified,flush=True)
if __name__=='__main__':main()
