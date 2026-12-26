"""Bounded, supervised reference PPO run using authorized public MIT source.

Run in Google Colab with an NVIDIA GPU and existing supported PyTorch 2.14 CUDA.
Does not invoke shell installer scripts, private motion data, network logging,
external checkpoints, real hardware, or an indefinite training loop.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import venv

UPSTREAM = "https://github.com/matthewhamilton3141/humanoid-volleyball.git"
REVISION = "eddac66d5a1e07e592fed6fb707476c870949a6b"
MJLAB = "https://github.com/mujocolab/mjlab.git"
MJLAB_PIN = "447b0ed"

def run(cmd, cwd, env, log, timeout):
    """Foreground, bounded execution; exit nonzero on failed/timed-out step."""
    print("+", " ".join(map(str,cmd)), flush=True)
    with log.open("w") as fp:
        subprocess.run([str(x) for x in cmd], cwd=cwd, env=env, stdout=fp,
                       stderr=subprocess.STDOUT, check=True, timeout=timeout)
    print(log.read_text()[-5000:], flush=True)

def git_output(repo, *args):
    return subprocess.check_output(["git","-C",str(repo),*args],text=True,timeout=30).strip()

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--work",type=Path,required=True,help="Fresh local path, not a synced Drive directory")
    ap.add_argument("--envs",type=int,default=32)
    ap.add_argument("--iterations",type=int,default=3)
    ap.add_argument("--eval-envs",type=int,default=32)
    ap.add_argument("--gpu",type=int,default=0)
    a=ap.parse_args()
    if not (16<=a.envs<=64 and 1<=a.iterations<=5 and 16<=a.eval_envs<=64 and a.gpu>=0):
        raise ValueError("Bounded run: 16–64 training/eval envs, 1–5 iterations")
    if not (sys.version_info.major==3 and 11<=sys.version_info.minor<=13):
        raise RuntimeError("Reference project supports Python 3.11–3.13; use matching Colab runtime.")
    import torch
    if not re.match(r"^2\.14\.",torch.__version__) or not torch.cuda.is_available() or a.gpu>=torch.cuda.device_count():
        raise RuntimeError("Requires existing PyTorch 2.14.x CUDA+working NVIDIA GPU; no CPU fallback.")
    root=a.work.resolve()
    root.mkdir(parents=True,exist_ok=False)
    logs=root/"evidence";logs.mkdir()
    repo=root/"upstream"
    env=dict(os.environ,CUDA_VISIBLE_DEVICES=str(a.gpu),PYTHONUNBUFFERED="1",
             WANDB_MODE="disabled",MUJOCO_GL="egl",PIP_DISABLE_PIP_VERSION_CHECK="1",
             PIP_NO_INPUT="1",TOKENIZERS_PARALLELISM="false")
    # Public MIT code only; sparse motion/script/task checkout, no data or recordings.
    run(["git","clone","--filter=blob:none","--no-checkout",UPSTREAM,repo],root,env,logs/"01-clone.log",180)
    run(["git","sparse-checkout","init","--cone"],repo,env,logs/"02-sparse.log",30)
    run(["git","sparse-checkout","set","motion","scripts","spike_task"],repo,env,logs/"03-source-paths.log",30)
    run(["git","checkout","--detach",REVISION],repo,env,logs/"04-source-pin.log",180)
    if git_output(repo,"rev-parse","HEAD")!=REVISION:raise RuntimeError("Wrong upstream revision")
    if "MIT License" not in (repo/"LICENSE").read_text():raise RuntimeError("Missing upstream permission notice")
    (logs/"UPSTREAM-LICENSE.txt").write_bytes((repo/"LICENSE").read_bytes())
    mj=repo/"third_party/mjlab";mj.parent.mkdir(exist_ok=True)
    run(["git","clone","--filter=blob:none","--no-checkout",MJLAB,mj],repo,env,logs/"05-mjlab-clone.log",180)
    run(["git","checkout","--detach",MJLAB_PIN],mj,env,logs/"06-mjlab-pin.log",180)
    mj_revision=git_output(mj,"rev-parse","HEAD")
    if not mj_revision.startswith(MJLAB_PIN):raise RuntimeError("Wrong mjlab pin")
    # Reuse the installed CUDA torch instead of replacing the user runtime.
    venv_dir=root/"venv"
    # Colab Python 3.13 lacks a functioning ensurepip; inherit existing pip
    # through this isolated system-site venv (verified runtime pip 26.2.2).
    venv.EnvBuilder(with_pip=False,system_site_packages=True).create(venv_dir)
    py=venv_dir/"bin/python"
    run([py,"-m","pip","--version"],repo,env,logs/"06a-inherited-pip.log",30)
    constraints=root/"constraints.txt"
    constraints.write_text(f"torch=={torch.__version__}\nrsl-rl-lib==5.5.2\n")
    run([py,"-m","pip","install","--constraint",constraints,
         "--extra-index-url","https://pypi.nvidia.com","--upgrade-strategy","only-if-needed",
         mj,repo],repo,env,logs/"07-dependencies.log",420)
    env["PYTHONPATH"]=str(repo)
    run([py,"-c", "import torch,warp as wp,mujoco,mjlab,spike_task; "
         "assert torch.cuda.is_available() and torch.__version__.startswith('2.14.'); "
         "assert wp.get_device('cuda:0').is_cuda; "
         "print(torch.__version__,torch.version.cuda,torch.cuda.get_device_name(0),mujoco.__version__,wp.__version__,mjlab.__file__)"],
        repo,env,logs/"08-device.log",90)
    # This is a synthetic keyframe reference generation, not a trained trajectory.
    run([py,"motion/synth_spike.py","--name","synth_spike","--device","cuda:0"],repo,env,logs/"09-synthetic-motion.log",300)
    clip=repo/"motions/synth_spike.npz"
    if not clip.is_file() or not clip.with_suffix(".json").is_file():raise RuntimeError("Synthetic motion not generated")
    env["SPIKE_MOTION"]=str(clip)
    env["SPIKE_NET_HEIGHT"]="1.0"
    # Upstream smoke may fail if the open-loop reference falls or intercepts the
    # set early. Preserve the output; only proceed if both upstream gates passed.
    run([py,"scripts/smoke.py","--motion",clip,"--envs",str(a.envs),"--steps","400","--policy","ref","--no-offsets"],
        repo,env,logs/"10-reference-smoke.log",300)
    # Programmatic configuration avoids ambiguous boolean CLI flag syntax.
    train=root/"train_bounded.py"
    train.write_text(f'''import torch, warp as wp
from dataclasses import replace
from pathlib import Path
import spike_task.tasks
from mjlab.scripts.train import TrainConfig, launch_training
assert torch.cuda.is_available() and wp.get_device("cuda:0").is_cuda
cfg=TrainConfig.from_task("Spike-G1-Easy")
cfg=replace(cfg,log_root={str(root/"runs")!r},gpu_ids=[0],enable_nan_guard=True)
cfg.env.scene.num_envs={a.envs}
cfg.agent.seed=42
cfg.agent.max_iterations={a.iterations}
cfg.agent.num_steps_per_env=24
cfg.agent.save_interval=1
cfg.agent.run_name="synthetic_reference_smoke"
cfg.agent.logger="tensorboard"
cfg.agent.upload_model=False
cfg.env.commands["motion"].motion_file={str(clip)!r}
assert cfg.env.commands["motion"].flight is None, "Require reset-only incoming ball"
launch_training("Spike-G1-Easy",cfg)
''')
    begin=time.monotonic()
    run([py,train],repo,env,logs/"11-ppo.log",420)
    elapsed=time.monotonic()-begin
    if "device=cuda:0" not in (logs/"11-ppo.log").read_text():raise RuntimeError("Training CUDA device not observed")
    checkpoints=sorted((root/"runs").rglob("model_*.pt"),key=lambda p:int(p.stem.rsplit("_",1)[1]))
    if not checkpoints:raise RuntimeError("No checkpoint after bounded PPO")
    ckpt=checkpoints[-1]
    # Locally authored evaluator counts each independent first attempt once.
    evaluate=root/"evaluate_first_attempt.py"
    evaluate.write_text(f'''import json, numpy as np, torch
from dataclasses import asdict
from pathlib import Path
import spike_task.tasks
from mjlab.envs import ManagerBasedRlEnv
from mjlab.rl import RslRlVecEnvWrapper
from mjlab.tasks.registry import load_env_cfg, load_rl_cfg, load_runner_cls
assert torch.cuda.is_available()
task="Spike-G1-Easy";seed=2719
cfg=load_env_cfg(task,play=True)
cfg.scene.num_envs={a.eval_envs};cfg.seed=seed
cfg.episode_length_s=12.
cfg.commands["motion"].sampling_mode="start"
cfg.commands["motion"].motion_file={str(clip)!r}
assert cfg.commands["motion"].flight is None
env=ManagerBasedRlEnv(cfg,device="cuda:0")
agent_cfg=load_rl_cfg(task)
wrapped=RslRlVecEnvWrapper(env,clip_actions=agent_cfg.clip_actions)
runner=load_runner_cls(task)(wrapped,asdict(agent_cfg),device="cuda:0")
runner.load({str(ckpt)!r},load_cfg={{"actor":True}},strict=True,map_location="cuda:0")
policy=runner.get_inference_policy(device="cuda:0");obs=wrapped.get_observations()
cmd=env.command_manager.get_term("motion")
live=torch.ones(env.num_envs,dtype=torch.bool,device="cuda:0")
flags={{k:torch.zeros_like(live) for k in ("hit","land_in","netted","bad_touch","fall")}}
try:
  with torch.inference_mode():
    for _ in range(cmd.motion.time_step_total+1):
      if not live.any():break
      previous=cmd.time_steps.clone()
      action=policy(obs);obs,reward,done,_=wrapped.step(action)
      assert torch.isfinite(action).all() and torch.isfinite(reward).all()
      assert torch.isfinite(cmd.ball_pos_w).all() and torch.isfinite(cmd.ball_vel_w).all()
      for k in ("hit","land_in","netted","bad_touch"):
        flags[k]|=live & getattr(cmd,"ev_"+k)
      flags["fall"]|=live & done.bool() & ~env.termination_manager.time_outs
      live &= ~done.bool() & (cmd.time_steps>=previous)
    clean=flags["hit"]&flags["land_in"]&~flags["netted"]&~flags["bad_touch"]&~flags["fall"]&~live
    result={{"seed":seed,"task":task,"attempts":env.num_envs,"counts":{{k:int(v.sum()) for k,v in flags.items()}},"unfinished":int(live.sum()),"clean":int(clean.sum()),"device":str(env.device),"scope":"Independent first-attempt standing synthetic-reference smoke; not a solved policy."}}
    Path({str(logs/"12-independent-eval.json")!r}).write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))
finally:env.close()
''')
    run([py,evaluate],repo,env,logs/"12-independent-eval.log",300)
    manifest={"schemaVersion":1,"kind":"bounded-upstream-synthetic-volleyball-ppo-reference",
              "upstream":UPSTREAM,"upstreamRevision":REVISION,"mjlabRevision":mj_revision,
              "torch":torch.__version__,"gpu":torch.cuda.get_device_name(a.gpu),
              "trainEnvs":a.envs,"iterations":a.iterations,"nominalTransitions":a.envs*a.iterations*24,
              "trainingSeconds":elapsed,"motionSha256":sha(clip),"checkpointSha256":sha(ckpt),
              "checkpointPath":str(ckpt.relative_to(root)),"evaluation":json.loads((logs/"12-independent-eval.json").read_text()),
              "scope":"Only a bounded smoke; no private motion data, legal rally or general success claims."}
    (logs/"manifest.json").write_text(json.dumps(manifest,indent=2,allow_nan=False))
    print(json.dumps(manifest,indent=2),flush=True)
if __name__=="__main__":main()
