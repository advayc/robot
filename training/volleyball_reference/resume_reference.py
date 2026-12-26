"""Continue a locally generated paired-source PPO experiment under a new run name."""
from __future__ import annotations
import argparse
from dataclasses import replace
import hashlib
import os
from pathlib import Path
import re
import subprocess

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root",type=Path,required=True,help="Original experiment work directory (root/runs)")
    ap.add_argument("--checkpoint",type=Path,required=True)
    ap.add_argument("--expected-sha256",required=True,help="Exact locally generated checkpoint digest")
    ap.add_argument("--motion",type=Path,required=True)
    ap.add_argument("--motion-sha256",required=True)
    ap.add_argument("--run-name",required=True)
    ap.add_argument("--iterations",type=int,default=40)
    ap.add_argument("--envs",type=int,default=64)
    ap.add_argument("--seed",type=int,default=43)
    args=ap.parse_args()
    if not 1<=args.iterations<=100 or not 16<=args.envs<=128 or not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}",args.run_name):
        raise ValueError("Use an explicit bounded continuation budget and safe new run name")
    root=args.root.resolve();checkpoint=args.checkpoint.resolve();motion=args.motion.resolve()
    checkpoint.relative_to(root/"runs"/"g1_spike")
    motion.relative_to(root/"upstream"/"motions")
    if sha(checkpoint)!=args.expected_sha256 or sha(motion)!=args.motion_sha256:
        raise ValueError("Local generated artifact fingerprint mismatch")
    if any(p.name.endswith("_"+args.run_name) for p in (root/"runs"/"g1_spike").iterdir()):
        raise ValueError("Choose a fresh run name; preserve prior attempts")
    repo=root/"upstream"
    assert subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()=="eddac66d5a1e07e592fed6fb707476c870949a6b"
    assert subprocess.check_output(["git","-C",str(repo/"third_party/mjlab"),"rev-parse","HEAD"],text=True).strip().startswith("447b0ed")
    os.environ["SPIKE_MOTION"]=str(motion)
    os.environ["SPIKE_NET_HEIGHT"]="1.0"
    os.environ["WANDB_MODE"]="disabled"
    import torch, warp as wp
    assert torch.cuda.is_available() and wp.get_device("cuda:0").is_cuda
    import spike_task.tasks
    from mjlab.scripts.train import TrainConfig,launch_training
    cfg=TrainConfig.from_task("Spike-G1-Easy")
    cfg=replace(cfg,log_root=str(root/"runs"),gpu_ids=[0],enable_nan_guard=True)
    cfg.env.scene.num_envs=args.envs
    cfg.agent.seed=args.seed
    cfg.agent.resume=True
    cfg.agent.load_run="^"+re.escape(checkpoint.parent.name)+"$"
    cfg.agent.load_checkpoint="^"+re.escape(checkpoint.name)+"$"
    cfg.agent.max_iterations=args.iterations
    cfg.agent.num_steps_per_env=24
    cfg.agent.save_interval=5
    cfg.agent.run_name=args.run_name
    cfg.agent.logger="tensorboard"
    cfg.agent.upload_model=False
    cfg.env.commands["motion"].motion_file=str(motion)
    assert cfg.env.commands["motion"].flight is None
    assert cfg.env.sim.mujoco.timestep==.005 and cfg.env.decimation==4
    print(f"Continuation from verified local {checkpoint.name} ({args.expected_sha256}); {args.envs} worlds × {args.iterations} updates × 24 steps. New train seed {args.seed}. Preserve all prior runs.",flush=True)
    launch_training("Spike-G1-Easy",cfg)
if __name__=="__main__":main()
