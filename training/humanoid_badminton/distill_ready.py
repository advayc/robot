"""Actual CPU/CUDA supervised residual warm-start from independent ready gate.

Teacher actions are recorded only as physical G1 advances through episodes.
No kinematic teleport, no prerecorded motion rendering; student is evaluated
without the teacher on independent physical goals. A rejected student never
becomes an approved PPO initialization.
"""
from __future__ import annotations
import argparse,hashlib,json,time
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv,DEFAULT_ASSETS,ACTOR_SHA,MODEL_SHA
from .official_ready_teacher import run
from .train_official_ppo import build_network
from .env import digest

def main():
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--teacher-report',required=True);p.add_argument('--output',required=True)
    p.add_argument('--previous-learner-report');p.add_argument('--previous-functional-report');p.add_argument('--device',choices=('cpu','cuda'),default='cuda');p.add_argument('--epochs',type=int,default=90)
    p.add_argument('--data-seed',type=int,default=651731);p.add_argument('--eval-seed',type=int,default=963107);p.add_argument('--seed',type=int,default=83);p.add_argument('--data-trials',type=int,default=12);p.add_argument('--eval-trials',type=int,default=12)
    a=p.parse_args()
    if not 1<=a.epochs<=500 or not 8<=a.data_trials<=50 or not 8<=a.eval_trials<=50 or a.data_seed==a.eval_seed:raise ValueError('Explicit bounded independent data and evaluation')
    raw=json.loads(Path(a.teacher_report).read_text())
    if raw.get('officialActorSha256')!=ACTOR_SHA or raw.get('officialModelSha256')!=MODEL_SHA or raw.get('sportsSourceSha256')!=digest() or not raw.get('teacherQualified'):
        raise ValueError('Independent exact-model readiness teacher gate required')
    if sum(x['qualified'] for x in raw['independent'])<7 or len(raw['independent'])!=8:raise ValueError('Teacher needs 7/8 independent physical ready+recover results')
    if a.data_seed in (raw['trainSeed'],raw['evalSeed']) or a.eval_seed in (raw['trainSeed'],raw['evalSeed']):raise ValueError('New independent data and eval seeds required')
    if raw.get('controlABI')!='v3-walk-settle-arm-curriculum':raise ValueError('Matching readiness control ABI required')
    frac=raw['readyFraction'];gain=raw['selectedGain'];balance=raw['selectedCounterbalance'];blend=raw['selectedBlend']
    if frac>.1000001:
        previous=json.loads(Path(a.previous_learner_report).read_text()) if a.previous_learner_report else None
        if not previous or not previous.get('qualifiedNative') or previous.get('controlABI')!='v3-walk-settle-arm-curriculum' or previous.get('modifiedSportsModelSha256')!=raw['modifiedSportsModelSha256'] or not 0<frac-previous.get('readyFraction',0)<=.1000001:
            raise ValueError('Larger fractional stage requires qualified immediately preceding actual learner')
        functional=json.loads(Path(a.previous_functional_report).read_text()) if a.previous_functional_report else None
        if not functional or functional.get('checkpointSha256')!=previous.get('checkpointSha256') or functional.get('modifiedSportsModelSha256')!=raw['modifiedSportsModelSha256'] or functional.get('readyFraction')!=previous.get('readyFraction') or len(functional.get('trials',[]))<8 or functional.get('functionalQualified',0)/len(functional['trials'])<.875:
            raise ValueError('Larger learned stage requires prior actual racket-height/3D-reach/worst-joint functional gate')
    e=OfficialResidualEnv(a.assets,stage='ready',ready_fraction=frac)
    if hashlib.sha256(e.xml.encode()).hexdigest()!=raw['modifiedSportsModelSha256']:raise ValueError('Physical variant hash mismatch')
    rng=np.random.default_rng(a.data_seed);data=[];X=[];Y=[]
    for seed in rng.integers(2**31,size=a.data_trials).tolist():
        r=run(a.assets,seed,frac,gain,counterbalance=balance,blend=blend,record=True);trace=r.pop('trace')
        if r['qualified']:
            # Structured residual stage starts only after the source actor
            # has actually moved and settled. Learn post-5.5s arm residual,
            # while preserving exact source locomotion during approach.
            late=[t for t in trace if t['obs'][127]>=5.5/8-1e-5]
            X.extend(t['obs'] for t in late);Y.extend(t['action'] for t in late)
        data.append(r);print('DATA',seed,r['qualified'],r['result']['arm_mean_absolute_error_rad'],flush=True)
    count=sum(x['qualified'] for x in data)
    if count/a.data_trials<.75:raise RuntimeError(f'Physical imitation data gate failed {count}/{a.data_trials}; no training')
    import torch
    if a.device=='cuda' and not torch.cuda.is_available():raise RuntimeError('CUDA requested and unavailable; refusing silent CPU fallback')
    torch.manual_seed(a.seed)
    if a.device=='cuda':torch.cuda.manual_seed_all(a.seed)
    dev=torch.device(a.device);net=build_network(torch).to(dev);optim=torch.optim.AdamW(net.parameters(),lr=8e-4,weight_decay=1e-5)
    x=torch.tensor(np.asarray(X,dtype=np.float32),device=dev);y=torch.tensor(np.asarray(Y,dtype=np.float32),device=dev)
    weight=torch.ones(29,device=dev);weight[torch.tensor(e.right,device=dev)]=4.
    losses=[];start=time.monotonic()
    for epoch in range(a.epochs):
        for idx in torch.randperm(len(x),device=dev).split(128):
            mean,_,_=net(x[idx]);pred=torch.tanh(mean);loss=((pred-y[idx]).square()*weight).mean()
            optim.zero_grad(set_to_none=True);loss.backward();torch.nn.utils.clip_grad_norm_(net.parameters(),2.);optim.step()
        if epoch==0 or (epoch+1)%10==0 or epoch==a.epochs-1:
            with torch.no_grad():losses.append({'epoch':epoch+1,'MSE':float(((torch.tanh(net(x)[0])-y).square()*weight).mean().item())})
            print(losses[-1],flush=True)
    if dev.type=='cuda':torch.cuda.synchronize()
    seconds=time.monotonic()-start;net.eval()
    rng=np.random.default_rng(a.eval_seed);results=[]
    for seed in rng.integers(2**31,size=a.eval_trials).tolist():
        o,_=e.reset(seed=seed)
        for _ in range(400):
            ac=np.zeros(29)
            if e.data.time>=5.5:
                with torch.no_grad():pred=torch.tanh(net(torch.tensor(o[None],device=dev))[0])[0].cpu().numpy()
                ac[e.right]=pred[e.right]
                if balance>0:ac[e.left]=pred[e.left]
            o,r,ter,trunc,info=e.step(ac)
            if ter or trunc:break
        qualified=bool(info['valid'] and not info['fell'] and not info['outside'] and info['recovered'] and info['time']>=7.99 and info['arm_mean_absolute_error_rad']<=max(.06,min(.15,.6*frac)) and info['target_distance_m']<=.30 and abs(info['heading_rad'])<=.35)
        results.append({'seed':seed,'qualified':qualified,'result':info});print('EVAL',seed,qualified,info['arm_mean_absolute_error_rad'],info['recovered'],flush=True)
    passed=sum(x['qualified'] for x in results);qualified=passed/len(results)>=.875
    out=Path(a.output);out.mkdir(parents=True,exist_ok=True)
    path=out/('qualified-distilled-ready.npz' if qualified else 'rejected-distilled-ready.npz')
    np.savez_compressed(path,**{k:v.detach().cpu().numpy() for k,v in net.state_dict().items()})
    report={'schemaVersion':1,'officialActorSha256':ACTOR_SHA,'officialModelSha256':MODEL_SHA,'sportsSourceSha256':digest(),'modifiedSportsModelSha256':raw['modifiedSportsModelSha256'],
            'readyFraction':frac,'controlABI':'v3-walk-settle-arm-curriculum','teacherReportSha256':hashlib.sha256(Path(a.teacher_report).read_bytes()).hexdigest(),'teacherGate':raw['independentQualified'],
            'dataSeed':a.data_seed,'dataEpisodes':data,'qualifiedDataEpisodes':count,'actualTeacherSamples':len(X),'evaluationSeed':a.eval_seed,
            'losses':losses,'device':str(dev),'cudaDevice':torch.cuda.get_device_name(dev) if dev.type=='cuda' else None,'cudaVersion':torch.version.cuda if dev.type=='cuda' else None,
            'torchVersion':str(torch.__version__),'trainingSeconds':seconds,'evalTrials':results,'qualifiedTrials':passed,'qualifiedNative':qualified,
            'checkpointSha256':hashlib.sha256(path.read_bytes()).hexdigest(),
            'scope':'Native learned small fractional arm residual after original external actor physically walks and settles. Source locomotion is preserved exactly until the explicit transition; no strike, simultaneous learned arm+gait or rally qualification.'}
    (out/'distilled-ready-report.json').write_text(json.dumps(report,indent=2)+'\n');print('QUALIFIED',qualified,passed,len(results))
if __name__=='__main__':main()
