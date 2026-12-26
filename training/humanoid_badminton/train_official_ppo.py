"""Bounded residual PPO readiness curriculum, CUDA optimizer optional.

Requires independent physical source-actor-with-tool baseline qualification
before allocating PyTorch. The initial stage learns a small arm posture
residual while keeping actual lower-body locomotion and original joint/force
limits. Larger readiness fractions require a qualified immediately
preceding stage. No full sports claim or auto-respawn during evaluation.
"""
from __future__ import annotations
import argparse,json,hashlib,time
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv, DEFAULT_ASSETS, ACTOR_SHA, MODEL_SHA
from .env import digest

def gate(report,assets,frac,previous=None,previous_functional=None):
    if report.get('officialActorSha256')!=ACTOR_SHA or report.get('officialModelSha256')!=MODEL_SHA or report.get('sportsSourceSha256')!=digest():
        raise ValueError('Exact sports/source actor report required')
    import hashlib
    e=OfficialResidualEnv(assets,stage='footwork')
    if report.get('modifiedSportsModelSha256')!=hashlib.sha256(e.xml.encode()).hexdigest():
        raise ValueError('Modified physical model differs')
    independent=[x for x in report.get('cases',[]) if x['split']=='independent']
    passed=sum(bool(x['qualifiedFootwork']) for x in independent)
    if len(independent)<8 or passed/len(independent)<.875:raise ValueError(f'Independent tool-footwork gate failed {passed}/{len(independent)}')
    if frac>.1000001:
        error='Larger readiness fraction requires immediately preceding independently qualified physical stage'
        if previous is None or not previous.get('qualifiedNative') or previous.get('modifiedSportsModelSha256')!=report['modifiedSportsModelSha256'] or previous.get('controlABI')!='v3-walk-settle-arm-curriculum' or not 0<frac-previous.get('readyFraction',0)<=.1000001:
            raise ValueError(error)
        if previous_functional is None or previous_functional.get('checkpointSha256')!=previous.get('checkpointSha256') or previous_functional.get('modifiedSportsModelSha256')!=report['modifiedSportsModelSha256'] or previous_functional.get('readyFraction')!=previous.get('readyFraction') or len(previous_functional.get('trials',[]))<8 or previous_functional.get('functionalQualified',0)/len(previous_functional['trials'])<.875:
            raise ValueError('Previous stage must pass actual racket height/3D reach/worst-joint functional gate, not just mean arm error')
    return {'trials':len(independent),'qualified':passed}

def build_network(torch):
    class ActorCritic(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.body=torch.nn.Sequential(torch.nn.Linear(150,128),torch.nn.Tanh(),torch.nn.Linear(128,128),torch.nn.Tanh())
            self.actor=torch.nn.Linear(128,29);self.value=torch.nn.Linear(128,1)
            self.logstd=torch.nn.Parameter(torch.full((29,),-2.3))
            torch.nn.init.uniform_(self.actor.weight,-.003,.003);torch.nn.init.zeros_(self.actor.bias)
        def forward(self,x):
            h=self.body(torch.clamp(x,-10,10));return self.actor(h),self.logstd.clamp(-3.,-.7).expand_as(self.actor(h)),self.value(h).squeeze(-1)
    return ActorCritic()

def train(args,baseline,previous):
    prior_functional=json.loads(Path(args.previous_functional_report).read_text()) if args.previous_functional_report else None
    baseline_gate=gate(baseline,args.assets,args.ready_fraction,previous,prior_functional)
    import torch
    if args.device=='cuda' and not torch.cuda.is_available():raise RuntimeError('CUDA requested but unavailable; refusing silent fallback')
    dev=torch.device(args.device);torch.manual_seed(args.seed)
    if dev.type=='cuda':torch.cuda.manual_seed_all(args.seed)
    if args.policy_seed==args.eval_seed or args.eval_seed==baseline['independentSeed']:raise ValueError('Independent eval seed required')
    net=build_network(torch).to(dev);anchor=None;anchor_balance=0.
    if args.anchored and (previous is None or not args.previous_checkpoint or not args.previous_teacher_report or args.init_teacher_report):
        raise ValueError('Anchored correction requires exact previous learned+teacher checkpoints, not another initialization')
    if previous is not None and args.previous_checkpoint:
        # Safe numeric-only NPZ from an independently qualified stage.
        path=Path(args.previous_checkpoint)
        if hashlib.sha256(path.read_bytes()).hexdigest()!=previous.get('checkpointSha256'):raise ValueError('Previous checkpoint hash mismatch')
        arr=np.load(path,allow_pickle=False)
        if args.anchored:
            teacher_path=Path(args.previous_teacher_report);teacher=json.loads(teacher_path.read_text())
            if hashlib.sha256(teacher_path.read_bytes()).hexdigest()!=previous.get('teacherReportSha256') or teacher.get('readyFraction')!=previous.get('readyFraction'):
                raise ValueError('Exact previously qualified anchor action mask required')
            anchor_balance=float(teacher['selectedCounterbalance']);anchor=build_network(torch).to(dev)
            anchor.load_state_dict({k:torch.tensor(arr[k],device=dev) for k in anchor.state_dict()})
            anchor.eval()
            for par in anchor.parameters():par.requires_grad_(False)
            # Corrections start near zero; the known functional anchor is
            # never overwritten by random full-body exploration.
            with torch.no_grad():net.actor.weight.zero_();net.actor.bias.zero_()
        else:net.load_state_dict({k:torch.tensor(arr[k],device=dev) for k in net.state_dict()})
        with torch.no_grad():net.logstd.fill_(-2.9)
    if args.init_teacher_report or args.init_teacher_checkpoint:
        if not args.init_teacher_report or not args.init_teacher_checkpoint:raise ValueError("Both independently qualified teacher student report and checkpoint required")
        t=json.loads(Path(args.init_teacher_report).read_text());p=Path(args.init_teacher_checkpoint)
        if not t.get("qualifiedNative") or t.get("readyFraction")!=args.ready_fraction or t.get("modifiedSportsModelSha256")!=baseline["modifiedSportsModelSha256"] or t.get("controlABI")!="v3-walk-settle-arm-curriculum" or hashlib.sha256(p.read_bytes()).hexdigest()!=t.get("checkpointSha256"):
            raise ValueError("Qualified same-fraction teacher-distilled checkpoint required")
        arr=np.load(p,allow_pickle=False);net.load_state_dict({k:torch.tensor(arr[k],device=dev) for k in net.state_dict()})
    optim=torch.optim.Adam(net.parameters(),lr=2e-4 if args.anchored else 3e-4)
    cuda_optimizer_ms=0.;cuda_grad_verified=False
    if dev.type=='cuda':torch.cuda.reset_peak_memory_stats(dev)
    env=[OfficialResidualEnv(args.assets,stage='ready',seed=args.policy_seed+i,ready_fraction=args.ready_fraction) for i in range(args.envs)]
    warmup_steps=0;warmup_failures=[]
    def settled_reset(e,seed=None):
        nonlocal warmup_steps
        # Actual original actor moves and settles before the learned residual
        # stage. Training begins only after physical warm-up, not a teleport.
        for retry in range(6):
            o,_=e.reset(seed=seed if retry==0 else None)
            terminal=False
            while e.data.time<5.5-1e-9:
                o,_,term,trunc,info=e.step(np.zeros(29));warmup_steps+=1
                if term or trunc:terminal=True;warmup_failures.append(info);break
            if not terminal:return o
        raise RuntimeError('Physical source warmup repeatedly failed; refusing to train')
    obs=np.stack([settled_reset(e,args.policy_seed+i) for i,e in enumerate(env)])
    episodes=[];updates=[];start=time.monotonic()
    def tensor(x):return torch.as_tensor(x,dtype=torch.float32,device=dev)
    def actual_action(e,o,correction):
        if anchor is None:return correction
        # Prior qualified action is evaluated at its own fraction and exact
        # action mask. Measure actual stability before applying a correction.
        z=np.asarray(o,dtype=np.float32).copy();z[128]=previous['readyFraction']
        with torch.no_grad():pred=torch.tanh(anchor(tensor(z[None]))[0])[0].cpu().numpy()
        base=np.zeros(29);base[e.right]=pred[e.right]
        if anchor_balance>0:base[e.left]=pred[e.left]
        bounds=np.full(29,.055);bounds[e.right]=.14;bounds[e.left]=.06
        tilt=2*np.arcsin(min(1.,np.hypot(e.data.qpos[4],e.data.qpos[5])))
        velocity=float(np.linalg.norm(e.data.qvel[:2]))
        stability=min(1.,max(0.,(.24-tilt)/.12),max(0.,(.38-velocity)/.25))
        return np.clip(base+bounds*np.asarray(correction)*stability,-1,1)
    def logprob(mean,logstd,u):
        # Correct tanh-squashed Gaussian log density.
        return (torch.distributions.Normal(mean,logstd.exp()).log_prob(u)-torch.log(1-torch.tanh(u).square()+1e-6)).sum(dim=-1)
    for update in range(args.updates):
        oo=[];uu=[];lp=[];vv=[];rr=[];done=[]
        for _ in range(args.horizon):
            x=tensor(obs)
            with torch.no_grad():
                mean,logstd,value=net(x);u=mean+logstd.exp()*torch.randn_like(mean);a=torch.tanh(u);old=logprob(mean,logstd,u)
            oo.append(obs.copy());uu.append(u.cpu().numpy());lp.append(old.cpu().numpy());vv.append(value.cpu().numpy())
            next_obs=[];rewards=[];dones=[]
            for i,(e,ai) in enumerate(zip(env,a.cpu().numpy())):
                o,r,term,trunc,info=e.step(actual_action(e,obs[i],ai));terminal=term or trunc
                rewards.append(r);dones.append(terminal)
                if terminal:
                    episodes.append({'update':update,'environment':i,**info})
                    o=settled_reset(e)  # explicit new physically warmed training episode
                next_obs.append(o)
            obs=np.stack(next_obs);rr.append(rewards);done.append(dones)
        with torch.no_grad():last=net(tensor(obs))[2].cpu().numpy()
        v=np.asarray(vv);r=np.asarray(rr);d=np.asarray(done,float);adv=np.zeros_like(v);next_adv=np.zeros(args.envs)
        for t in reversed(range(args.horizon)):
            after=last if t==args.horizon-1 else v[t+1]
            delta=r[t]+.99*after*(1-d[t])-v[t]
            next_adv=delta+.99*.95*(1-d[t])*next_adv;adv[t]=next_adv
        ret=adv+v;adv=(adv-adv.mean())/(adv.std()+1e-8)
        X=tensor(np.asarray(oo).reshape(-1,150));U=tensor(np.asarray(uu).reshape(-1,29));L=tensor(np.asarray(lp).reshape(-1))
        V=tensor(ret.reshape(-1));A=tensor(adv.reshape(-1));losses=[]
        if dev.type=='cuda':cuda_begin=torch.cuda.Event(enable_timing=True);cuda_end=torch.cuda.Event(enable_timing=True);cuda_begin.record()
        for _ in range(4):
            for idx in torch.randperm(len(X),device=dev).split(128):
                mean,ls,value=net(X[idx]);new=logprob(mean,ls,U[idx]);ratio=(new-L[idx]).exp()
                actor=-torch.minimum(ratio*A[idx],ratio.clamp(.8,1.2)*A[idx]).mean()
                critic=.5*(value-V[idx]).square().mean()
                entropy=ls.mean()
                loss=actor+critic-.003*entropy
                optim.zero_grad(set_to_none=True);loss.backward();torch.nn.utils.clip_grad_norm_(net.parameters(),.5)
                if dev.type=='cuda':cuda_grad_verified=all(p.grad is None or p.grad.is_cuda for p in net.parameters()) and all(p.is_cuda for p in net.parameters())
                optim.step();losses.append(float(loss.item()))
        if dev.type=='cuda':cuda_end.record();cuda_end.synchronize();cuda_optimizer_ms+=cuda_begin.elapsed_time(cuda_end)
        item={'update':update+1,'meanReward':float(r.mean()),'meanOptimizationLoss':float(np.mean(losses)),'completedEpisodes':len(episodes)}
        updates.append(item);print(item,flush=True)
    if dev.type=='cuda':torch.cuda.synchronize()
    seconds=time.monotonic()-start
    rng=np.random.default_rng(args.eval_seed);ev=[];paired=[]
    net.eval()
    def qualified_result(info):
        return bool(info['valid'] and not info['fell'] and not info['outside'] and info['recovered'] and info['time']>=7.99 and info['arm_mean_absolute_error_rad']<=max(.06,min(.15,.6*args.ready_fraction)) and info['target_distance_m']<=.30 and abs(info['heading_rad'])<=.35 and info['arm_max_absolute_error_rad']<=.35 and info['racket_pose_error_m'] is not None and info['racket_pose_error_m']<=.24 and info['racket_z']>=info['racket_goal_z']-.15)
    def evaluate(seed,learned=True):
        e=OfficialResidualEnv(args.assets,stage='ready',seed=seed,ready_fraction=args.ready_fraction)
        o,_=e.reset(seed=seed)
        for _ in range(400):
            applied=np.zeros(29)
            if e.data.time>=5.5:
                if learned:
                    with torch.no_grad():a=torch.tanh(net(tensor(o[None]))[0])[0].cpu().numpy()
                else:a=np.zeros(29)
                applied=actual_action(e,o,a)
            o,r,ter,trunc,info=e.step(applied)
            if ter or trunc:break
        return {'seed':seed,'qualified':qualified_result(info),'result':info}
    for i in range(args.eval_trials):
        seed=int(rng.integers(2**31))
        if anchor is not None:paired.append(evaluate(seed,False))
        item=evaluate(seed,True);ev.append(item)
        print('EVAL',i,item['qualified'],item['result']['arm_mean_absolute_error_rad'],item['result']['recovered'],flush=True)
    passed=sum(x['qualified'] for x in ev);qualified=passed/len(ev)>=.875
    out=Path(args.output);out.mkdir(parents=True,exist_ok=True)
    path=out/('qualified-ready.npz' if qualified else 'rejected-ready.npz')
    np.savez_compressed(path,**{k:v.detach().cpu().numpy() for k,v in net.state_dict().items()})
    gpu_proof={'allOptimizedParametersOnCUDA':bool(cuda_grad_verified),'optimizerCUDAEventMilliseconds':float(cuda_optimizer_ms),'peakAllocatedCUDABytes':torch.cuda.max_memory_allocated(dev) if dev.type=='cuda' else 0,'adamMomentsOnCUDA':bool(dev.type=='cuda' and all(v.is_cuda for st in optim.state.values() for k,v in st.items() if k in ('exp_avg','exp_avg_sq'))),'sourcePhysics':'MuJoCo native CPU'}
    if dev.type=='cuda' and (not gpu_proof['allOptimizedParametersOnCUDA'] or not gpu_proof['adamMomentsOnCUDA'] or gpu_proof['optimizerCUDAEventMilliseconds']<=0):raise RuntimeError('CUDA optimization proof failed')
    report={'schemaVersion':1,'officialActorSha256':ACTOR_SHA,'officialModelSha256':MODEL_SHA,'sportsSourceSha256':digest(),'modifiedSportsModelSha256':baseline['modifiedSportsModelSha256'],
            'device':str(dev),'cudaDevice':torch.cuda.get_device_name(dev) if dev.type=='cuda' else None,'cudaVersion':torch.version.cuda if dev.type=='cuda' else None,
            'torchVersion':str(torch.__version__),'trainingSeconds':seconds,'gpuProof':gpu_proof,'anchoredCorrection':args.anchored,'pairedAnchorBaseline':paired,'anchorCheckpointSha256':previous.get('checkpointSha256') if anchor is not None else None,'realPolicySteps':args.updates*args.horizon*args.envs,'physicsSteps':4*(args.updates*args.horizon*args.envs+warmup_steps),'physicalSourceWarmupPolicySteps':warmup_steps,'physicalWarmupFailures':warmup_failures,
            'readyFraction':args.ready_fraction,'controlABI':'v3-walk-settle-arm-curriculum','baselineGate':baseline_gate,'trainingEpisodes':episodes,'updates':updates,'evalSeed':args.eval_seed,'evalTrials':ev,
            'qualifiedNative':qualified,'qualifiedTrials':passed,'pairedAnchorQualifiedTrials':sum(x['qualified'] for x in paired),'checkpointSha256':hashlib.sha256(path.read_bytes()).hexdigest(),
            'scope':'Native physical post-walk/settle racket-ready residual curriculum only; exact external source actor during pre-stage, learned full-body residual afterwards. No return, rally or browser claim; failed stages cannot advance.'}
    (out/'ready-ppo-report.json').write_text(json.dumps(report,indent=2)+'\n')
    print('QUALIFIED_READINESS',qualified,passed,len(ev))
def main():
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--baseline-report',required=True);p.add_argument('--output',required=True)
    p.add_argument('--device',choices=('cpu','cuda'),default='cuda');p.add_argument('--ready-fraction',type=float,default=.10);p.add_argument('--previous-report');p.add_argument('--previous-checkpoint');p.add_argument('--previous-functional-report');p.add_argument('--previous-teacher-report');p.add_argument('--anchored',action='store_true')
    p.add_argument('--init-teacher-report');p.add_argument('--init-teacher-checkpoint');p.add_argument('--envs',type=int,default=4);p.add_argument('--horizon',type=int,default=64);p.add_argument('--updates',type=int,default=64)
    p.add_argument('--seed',type=int,default=8121);p.add_argument('--policy-seed',type=int,default=9201);p.add_argument('--eval-seed',type=int,default=83171);p.add_argument('--eval-trials',type=int,default=12)
    a=p.parse_args()
    if not 0<a.ready_fraction<=1 or not 1<=a.envs<=32 or not 16<=a.horizon<=512 or not 1<=a.updates<=512 or not 8<=a.eval_trials<=100:
        raise ValueError('Explicit bounded training budget required')
    base=json.loads(Path(a.baseline_report).read_text());previous=json.loads(Path(a.previous_report).read_text()) if a.previous_report else None
    if a.ready_fraction>.1000001 and not a.previous_checkpoint:raise ValueError('Larger stage needs qualified previous checkpoint')
    train(a,base,previous)
if __name__=='__main__':main()
