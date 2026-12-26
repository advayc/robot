"""Bounded real CUDA PPO of a residual on the frozen official G1 teacher.

First stage = directional physical hand contact, not a legal volleyball pass.
Independent actual full over-net/landing gates remain visible even if zero.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import time
import numpy as np
from .model import POLICY_DIR,OUT
from .warp_env import WarpCourt

def clean(value):
    if isinstance(value,np.ndarray):return clean(value.tolist())
    if isinstance(value,list):return [clean(x) for x in value]
    if isinstance(value,dict):return {k:clean(v) for k,v in value.items()}
    if isinstance(value,(float,np.floating)):return float(value) if np.isfinite(value) else None
    return value

def context_bank(n,seed):
    rng=np.random.default_rng(seed)
    return np.stack((rng.uniform(-.025,.025,n),rng.uniform(.12,.18,n),rng.uniform(1.15,1.25,n)),1).tolist()
def summarize(metrics):
    return {k:sum(v) for k,v in metrics.items() if k in ("valid","recovered","handContact","directionalTouch","overNet","sportSuccess")}
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--policy-dir",type=Path,default=POLICY_DIR)
    p.add_argument("--court-dir",type=Path,default=OUT)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--worlds",type=int,default=32)
    p.add_argument("--iterations",type=int,default=8)
    p.add_argument("--mode",choices=("arm","whole"),default="arm")
    p.add_argument("--probe-only",action="store_true")
    p.add_argument("--warmstart",type=Path)
    p.add_argument("--expected-sha256")
    p.add_argument("--seed",type=int,default=43)
    a=p.parse_args()
    if not 1<=a.iterations<=30:raise ValueError("Explicit bounded PPO budget 1–30 iterations")
    a.out.mkdir(parents=True,exist_ok=False)
    env=WarpCourt(a.policy_dir,a.court_dir,a.worlds,a.mode);torch=env.torch
    from torch import nn
    torch.manual_seed(a.seed);np.random.seed(a.seed)
    H=120
    class Residual(nn.Module):
        def __init__(self):
            super().__init__()
            self.actor=nn.Sequential(nn.Linear(109,128),nn.Tanh(),nn.Linear(128,128),nn.Tanh(),nn.Linear(128,29))
            self.critic=nn.Sequential(nn.Linear(109,128),nn.Tanh(),nn.Linear(128,128),nn.Tanh(),nn.Linear(128,1))
            self.log_std=nn.Parameter(torch.full((29,),-.65))
            nn.init.zeros_(self.actor[-1].weight);nn.init.zeros_(self.actor[-1].bias)
        def distribution(self,obs):
            return torch.distributions.Normal(self.actor(obs),self.log_std.clamp(-3,0).exp())
        def value(self,obs):return self.critic(obs).squeeze(-1)
    policy=Residual().to("cuda")
    if a.mode=="whole":
        if not a.warmstart or not a.expected_sha256:raise ValueError("Whole-body mode requires accepted earlier locally generated arm residual artifact")
        if hashlib.sha256(a.warmstart.read_bytes()).hexdigest()!=a.expected_sha256:raise ValueError("Warmstart checksum mismatch")
        accepted=json.loads((a.warmstart.parent/"manifest.json").read_text())
        if not accepted.get("directionalAccepted") or accepted["checkpointSha256"]!=a.expected_sha256:raise ValueError("No accepted prior arm curriculum")
        policy.load_state_dict(torch.load(a.warmstart,map_location="cuda",weights_only=True))
    elif a.warmstart:raise ValueError("First arm candidate starts with exactly zero mean residual")
    optimizer=torch.optim.Adam(policy.parameters(),lr=3e-4)
    mask=env.mask.float()
    holdout=context_bank(a.worlds,2719)
    def eval_run(use_policy,contexts):
        obs=env.reset(contexts)
        with torch.inference_mode():
            for _ in range(H):
                correction=torch.tanh(policy.actor(obs)) if use_policy else torch.zeros((a.worlds,29),device="cuda")
                obs,_,_=env.step(correction)
        return clean(env.metrics())
    # Actual reset-only lateral feeder, native probes have first contact step37.
    # This validates CUDA integration and matched negative; do not train if it fails.
    baseline=eval_run(False,holdout)
    print("CUDA frozen teacher",json.dumps(summarize(baseline)),flush=True)
    (a.out/"frozen-negative.json").write_text(json.dumps(dict(contexts=holdout,metrics=baseline,metadata=env.meta),indent=2,allow_nan=False))
    if sum(baseline["valid"])<a.worlds or sum(baseline["recovered"])<math_ceil(.9*a.worlds) or sum(baseline["handContact"])<math_ceil(.75*a.worlds):
        raise RuntimeError("Actual compatible CUDA teacher/feeder smoke failed; preserve negatives, do not train")
    if a.probe_only:return
    history=[];start=time.perf_counter()
    for it in range(a.iterations):
        contexts=context_bank(a.worlds,a.seed*1000+it)
        obs=env.reset(contexts);alive=torch.ones(a.worlds,dtype=torch.bool,device="cuda")
        states=[];latents=[];logs=[];values=[];rewards=[];dones=[];masks=[]
        with torch.no_grad():
            for _ in range(H):
                dist=policy.distribution(obs);z=dist.sample();act=torch.tanh(z);lp=(dist.log_prob(z)*mask).sum(1);value=policy.value(obs)
                states.append(obs);latents.append(z);logs.append(lp);values.append(value);masks.append(alive.clone())
                obs,reward,done=env.step(act)
                rewards.append(torch.where(alive,reward,torch.zeros_like(reward)));dones.append(done|~alive)
                alive&=~done
            advantage=torch.zeros(a.worlds,device="cuda");advantages=[];future=torch.zeros_like(advantage)
            for k in reversed(range(H)):
                continuation=(~dones[k]).float()
                delta=rewards[k]+.99*future*continuation-values[k]
                advantage=delta+.99*.95*continuation*advantage;advantages.append(advantage)
                future=values[k]
            adv=torch.stack(list(reversed(advantages)));returns=adv+torch.stack(values)
            useful=torch.stack(masks).reshape(-1)
            flat=lambda x:torch.stack(x).reshape(-1,*x[0].shape[1:])[useful]
            o=flat(states);z=flat(latents);old=flat(logs);ret=returns.reshape(-1)[useful];ad=adv.reshape(-1)[useful]
            if len(o)<a.worlds or not torch.isfinite(o).all():raise RuntimeError("Invalid PPO rollout")
            ad=(ad-ad.mean())/(ad.std(unbiased=False)+1e-6)
        # Four bounded epochs, actual PPO ratios of the same latent Gaussian.
        # Squashed transform is fixed; Jacobian cancels ratio.
        for _ in range(4):
            for ids in torch.randperm(len(o),device="cuda").split(512):
                dist=policy.distribution(o[ids]);logp=(dist.log_prob(z[ids])*mask).sum(1)
                ratio=(logp-old[ids]).exp();objective=torch.minimum(ratio*ad[ids],ratio.clamp(.8,1.2)*ad[ids]).mean()
                value_loss=(policy.value(o[ids])-ret[ids]).square().mean()
                entropy=(dist.entropy()*mask).sum(1).mean()
                loss=-objective+.5*value_loss-.002*entropy
                if not torch.isfinite(loss):raise RuntimeError("Nonfinite PPO loss")
                optimizer.zero_grad();loss.backward();nn.utils.clip_grad_norm_(policy.parameters(),.5);optimizer.step()
        record=dict(iteration=it+1,nominalTransitions=a.worlds*H,actualLiveTransitions=int(useful.sum()),meanEpisodeReward=float(torch.stack(rewards).sum(0).mean()),**summarize(clean(env.metrics())))
        history.append(record);print(json.dumps(record),flush=True)
        (a.out/"curves.json").write_text(json.dumps(history,indent=2,allow_nan=False))
    learned=eval_run(True,holdout)
    elapsed=time.perf_counter()-start
    ckpt=a.out/"residual.pt";torch.save({k:v.detach().cpu() for k,v in policy.state_dict().items()},ckpt)
    base_sum=summarize(baseline);learn_sum=summarize(learned)
    # Never call this a sport skill based on directional contact alone.
    accepted=bool(learn_sum["valid"]==a.worlds and learn_sum["recovered"]>=base_sum["recovered"] and learn_sum["directionalTouch"]>=max(math_ceil(.25*a.worlds),base_sum["directionalTouch"]+3))
    manifest=dict(schemaVersion=1,kind="official-g1-volleyball-residual-cuda",metadata=env.meta,
                  trainingSeed=a.seed,holdoutSeed=2719,iterations=a.iterations,seconds=elapsed,
                  nominalTransitions=a.worlds*H*a.iterations,actualLiveTransitions=sum(r["actualLiveTransitions"] for r in history),
                  checkpointSha256=hashlib.sha256(ckpt.read_bytes()).hexdigest(),directionalAccepted=accepted,
                  baselineSummary=base_sum,learnedSummary=learn_sum,baseline=baseline,learned=learned,
                  heldoutContexts=holdout,scope="Directional touch stage, not a legal volleyball volley. Full sportSuccess is reported separately. Actual trained actor requires independent native/WASM compatibility before browser use.")
    (a.out/"manifest.json").write_text(json.dumps(clean(manifest),indent=2,allow_nan=False))
    print(json.dumps({k:v for k,v in manifest.items() if k not in ("baseline","learned","heldoutContexts")},indent=2),flush=True)
def math_ceil(x):
    import math
    return math.ceil(x)
if __name__=="__main__":main()
