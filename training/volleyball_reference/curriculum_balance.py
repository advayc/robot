"""Purposeful balance-first G1 curriculum in pinned synthetic volleyball stack.

Private experimental runner. Actual static teacher viability before any PPO;
same actor/action semantics, parked ball during this labeled non-sports stage.
"""
from __future__ import annotations
import argparse
from dataclasses import asdict
import hashlib
import json
import os
from pathlib import Path
import subprocess

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root",type=Path,required=True)
    p.add_argument("--output",type=Path,required=True,help="Fresh local curriculum directory")
    p.add_argument("--probe-only",action="store_true")
    p.add_argument("--envs",type=int,default=64)
    p.add_argument("--iterations",type=int,default=30)
    args=p.parse_args()
    if not 16<=args.envs<=64 or not 1<=args.iterations<=40:raise ValueError("Bounded balance curriculum budget")
    root=args.root.resolve();repo=root/"upstream";out=args.output.resolve();out.mkdir(parents=True,exist_ok=False)
    def git(path):return subprocess.check_output(["git","-C",str(path),"rev-parse","HEAD"],text=True,timeout=30).strip()
    if git(repo)!="eddac66d5a1e07e592fed6fb707476c870949a6b" or not git(repo/"third_party/mjlab").startswith("447b0ed"):raise RuntimeError("Pinned source mismatch")
    os.environ.update(WANDB_MODE="disabled",SPIKE_NET_HEIGHT="1.0")
    import torch, warp as wp
    from torch import nn
    assert torch.cuda.is_available() and wp.get_device("cuda:0").is_cuda
    import spike_task.tasks
    from spike_task.mdp import SpikeCommand,BALL_RADIUS
    from scripts.smoke import static_clip
    from mjlab.envs import ManagerBasedRlEnv
    from mjlab.rl import RslRlVecEnvWrapper
    from mjlab.tasks.registry import load_env_cfg,load_rl_cfg,load_runner_cls
    static=out/"static_reference.npz"
    static_clip(static,seconds=4.,fps=50)
    os.environ["SPIKE_MOTION"]=str(static)
    # This patch runs only in this fresh curriculum process, not the upstream
    # training repo or any independent sports evaluator. It parks the ball at
    # reset once, then source updates have no pending launch and no state writes.
    original=SpikeCommand._reset_ball
    def park_at_reset(self,env_ids):
        original(self,env_ids)
        if len(env_ids)==0:return
        state=torch.zeros(len(env_ids),13,device=self.device)
        state[:, :3]=self._env.scene.env_origins[env_ids]+torch.tensor([-3.,3.,BALL_RADIUS],device=self.device)
        state[:,3]=1.
        self.ball.write_root_state_to_sim(state,env_ids=env_ids)
        self.pending[env_ids]=False;self.ball_active[env_ids]=False
    SpikeCommand._reset_ball=park_at_reset
    def env_cfg(n,seed,perturbed,train):
        c=load_env_cfg("Spike-G1-Easy",play=True)
        c.scene.num_envs=n;c.seed=seed;c.episode_length_s=4. if train else 6.
        motion=c.commands["motion"];motion.motion_file=str(static);motion.sampling_mode="start"
        assert motion.flight is None
        # Clearly labeled stage: keep exact observation order, joint control,
        # source tracking/termination terms; do not reward hitting parked ball.
        for k in ("hand_ball","hit","spike_vel","over_net","net_fault","body_ball"):
            c.rewards.pop(k,None)
        for k in ("base_com","encoder_bias","foot_friction","push_robot"):c.events.pop(k,None)
        if perturbed:
            motion.pose_range={"x":(-.01,.01),"y":(-.01,.01),"z":(-.005,.005),"roll":(-.01,.01),"pitch":(-.01,.01),"yaw":(-.02,.02)}
            motion.velocity_range={k:(-.02,.02) for k in ("x","y","z","roll","pitch","yaw")}
            motion.joint_position_range=(-.01,.01)
        else:
            motion.pose_range={};motion.velocity_range={};motion.joint_position_range=(0.,0.)
        assert c.sim.mujoco.timestep==.005 and c.decimation==4
        return c
    def assess(env,policy,wrapped=None):
        cmd=env.command_manager.get_term("motion");robot=env.scene["robot"]
        first=torch.ones(env.num_envs,dtype=torch.bool,device=env.device)
        done=torch.zeros_like(first);fell=torch.zeros_like(first);bad=torch.zeros_like(first)
        minz=torch.full((env.num_envs,),float("inf"),device=env.device);peak=torch.zeros_like(minz)
        count=torch.zeros(env.num_envs,dtype=torch.long,device=env.device)
        obs=wrapped.get_observations() if wrapped else None
        with torch.inference_mode():
            for _ in range(cmd.motion.time_step_total+2):
                if not first.any():break
                prev=cmd.time_steps.clone()
                act=policy(obs) if wrapped else policy()
                assert torch.isfinite(act).all()
                if wrapped:
                    obs,r,term,_=wrapped.step(act);term=term.bool();truncated=env.termination_manager.time_outs
                    failed=term&~truncated
                else:
                    _,r,term,truncated,_=env.step(act);failed=term.bool()
                assert torch.isfinite(r).all() and torch.isfinite(cmd.ball_pos_w).all()
                q=robot.data.root_link_quat_w;z=robot.data.root_link_pos_w[:,2]-env.scene.env_origins[:,2]
                tilt=2*torch.asin(q[:,1:3].norm(dim=1).clamp(0,1))
                minz=torch.where(first,torch.minimum(minz,z),minz);peak=torch.where(first,torch.maximum(peak,tilt),peak)
                bad|=first&((z<.65)|(tilt>.25)|cmd._sensor_touch(cmd.cfg.net_contact_sensor))
                fell|=first&failed;count+=first.long()
                wrap=cmd.time_steps<prev
                done|=first&wrap&~failed
                first&=~(wrap|term.bool()|truncated.bool())
            complete=done&~fell&~bad&~first
        return dict(attempts=env.num_envs,complete=int(complete.sum()),falls=int(fell.sum()),envelopeFaults=int(bad.sum()),
                    unfinished=int(first.sum()),minPelvisHeightM=minz.cpu().tolist(),peakTiltRad=peak.cpu().tolist(),
                    controlSteps=count.cpu().tolist(),scope="Static balance only, no active ball or sports success.")
    gates=[]
    for seed,jitter in ((1781,False),(1782,True)):
        env=ManagerBasedRlEnv(env_cfg(16,seed,jitter,False),device="cuda:0")
        try:
            env.reset();act=env.action_manager.get_term("joint_pos");cmd=env.command_manager.get_term("motion")
            report=assess(env,lambda:(cmd.joint_pos-act.offset)/act.scale)
            report.update(seed=seed,perturbed=jitter);gates.append(report)
            print("TEACHER",json.dumps(report),flush=True)
        finally:env.close()
    (out/"teacher-probes.json").write_text(json.dumps(gates,indent=2,allow_nan=False))
    # 95% threshold means at least 31/32 across both, nominal all stable.
    if gates[0]["complete"]!=16 or sum(x["complete"] for x in gates)<31:
        raise RuntimeError("Actual static teacher not viable; preserve failures and STOP. Do not imitate.")
    if args.probe_only:return
    env=ManagerBasedRlEnv(env_cfg(args.envs,43,True,True),device="cuda:0")
    try:
        cfg=load_rl_cfg("Spike-G1-Easy");cfg.seed=43;cfg.num_steps_per_env=24
        cfg.max_iterations=args.iterations;cfg.save_interval=5;cfg.logger="tensorboard";cfg.upload_model=False
        cfg.actor.distribution_cfg["init_std"]=.15
        cfg.algorithm.learning_rate=3e-4
        wrapped=RslRlVecEnvWrapper(env,clip_actions=cfg.clip_actions)
        runs=out/"trained_static";runs.mkdir()
        runner=load_runner_cls("Spike-G1-Easy")(wrapped,asdict(cfg),str(runs),device="cuda:0")
        actor=runner.alg.get_policy()
        cmd=env.command_manager.get_term("motion");act=env.action_manager.get_term("joint_pos")
        target=((cmd.joint_pos-act.offset)/act.scale)[0].detach()
        # With this verified static teacher, constant mean exact target; train
        # from fresh critic/optimizer and low Gaussian exploration, not failed
        # full-swing weights or behavior-cloning an unstable trajectory.
        linear=[q for q in actor.modules() if isinstance(q,nn.Linear)]
        assert linear and linear[-1].out_features==29 and target.shape==(29,)
        with torch.no_grad():
            linear[-1].weight.zero_();linear[-1].bias.copy_(target)
            initial=actor(wrapped.get_observations())
            assert torch.allclose(initial,target.expand_as(initial),atol=1e-5,rtol=1e-5)
        runner.learn(num_learning_iterations=args.iterations,init_at_random_ep_len=True)
    finally:env.close()
    ckpts=sorted(runs.glob("model_*.pt"),key=lambda p:int(p.stem.split("_")[-1]))
    if not ckpts:raise RuntimeError("No learned static checkpoint")
    checkpoint=ckpts[-1];results=[]
    for seed in (2719,2720):
        env=ManagerBasedRlEnv(env_cfg(16,seed,True,False),device="cuda:0")
        try:
            cfg=load_rl_cfg("Spike-G1-Easy");wrapped=RslRlVecEnvWrapper(env,clip_actions=cfg.clip_actions)
            runner=load_runner_cls("Spike-G1-Easy")(wrapped,asdict(cfg),device="cuda:0")
            runner.load(str(checkpoint),load_cfg={"actor":True},strict=True,map_location="cuda:0")
            q=assess(env,runner.get_inference_policy(device="cuda:0"),wrapped);q["seed"]=seed;results.append(q)
        finally:env.close()
    manifest=dict(kind="actual-static-balance-curriculum",trainEnvs=args.envs,iterations=args.iterations,
                  nominalTransitions=args.envs*args.iterations*24,checkpoint=str(checkpoint.relative_to(out)),
                  checkpointSha256=hashlib.sha256(checkpoint.read_bytes()).hexdigest(),teacher=gates,eval=results,
                  staticAccepted=sum(r["complete"] for r in results)>=31,scope="Only static balance stage. Full volleyball remains unverified.")
    (out/"manifest.json").write_text(json.dumps(manifest,indent=2,allow_nan=False))
    print(json.dumps(manifest,indent=2))
if __name__=="__main__":main()
