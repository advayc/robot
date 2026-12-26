"""Train, resume, validate and export one policy for one repository MJCF."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

import mujoco
import numpy as np
import torch

from .env import ROOT, ROBOTS, Environments, command_modes, load_spec, REWARD_DEFAULTS, reward_weights
from .evaluate import evaluate
from .policy import ActorCritic
from .ppo import PPOConfig, ppo_update


def set_device(value):
    device = torch.device("cuda:0" if value == "auto" and torch.cuda.is_available()
                          else "cpu" if value == "auto" else value)
    if device.type == "cuda":
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA explicitly requested, but no CUDA device is available.")
        torch.cuda.set_device(device)
    return device


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix+".tmp")
    tmp.write_text(json.dumps(data, indent=2, allow_nan=False)+"\n")
    os.replace(tmp, path)


def checkpoint(path, spec, actor, optimizer, update, settings, report, history):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    torch.save(dict(version=1, spec=spec.manifest(), model=actor.state_dict(),
                    optimizer=optimizer.state_dict(), update=update,
                    settings=settings, report=report, history=history), tmp)
    os.replace(tmp, path)


def load_checkpoint(path, spec, device="cpu"):
    # Only load a local checkpoint produced by this trainer; weights_only prevents
    # ordinary arbitrary Python object deserialization.
    data = torch.load(path, map_location=device, weights_only=True)
    if data["version"] != 1 or data["spec"] != spec.manifest():
        raise ValueError("Checkpoint schema, robot XML or control contract mismatch.")
    return data


def train(args):
    device = set_device(args.device)
    if args.backend == "warp" and device.type != "cuda":
        raise RuntimeError("Warp must use CUDA; choose --backend cpu for a CPU smoke test.")
    torch.set_num_threads(args.torch_threads)
    torch.manual_seed(args.seed)
    spec = load_spec(args.robot, args.control_steps)
    reward = reward_weights({key: getattr(args, "reward_" + key, default)
                             for key, default in REWARD_DEFAULTS.items()})
    settings = dict(robot=args.robot, control_steps=args.control_steps, prior=not args.scratch,
                    modes=args.modes, seed=args.seed, backend=args.backend,
                    worlds=args.worlds, horizon=args.horizon, reward=reward)
    actor = ActorCritic(spec, not args.scratch).to(device)
    if not args.scratch:
        warm = actor.warmstart(spec)
    else:
        warm = None
    opt = torch.optim.Adam([p for p in actor.parameters() if p.requires_grad], lr=args.lr)
    best_path = args.out / "best.pt"
    latest_path = args.out / "latest.pt"
    history = []
    start = 0
    if args.resume:
        data = load_checkpoint(args.resume, spec, device=device)
        saved_settings = dict(data["settings"])
        saved_settings.setdefault("reward", REWARD_DEFAULTS.copy())
        if saved_settings != settings:
            raise ValueError("Resume requires same robot, backend, seed, world count, horizon, modes, prior mode and reward weights.")
        actor.load_state_dict(data["model"])
        opt.load_state_dict(data["optimizer"])
        start = data["update"]
        history = list(data["history"])
        torch.manual_seed(args.seed + start)
    # This validation split selects checkpoints. Export uses a separate report seed.
    before = evaluate(spec, actor, seed=913, episodes=args.eval_episodes,
                      modes=args.modes, device=device, workers=args.workers)
    best = (-1, -float("inf"))
    if best_path.exists() and args.resume:
        saved = load_checkpoint(best_path, spec, device)
        best = (saved["report"]["total_passed"], saved["report"]["score"])
    atomic_json(args.out / "initial.json", dict(warmstart_control_rmse=warm, validation=before,
                                               settings=settings,
                                               device=str(device), mujoco=mujoco.__version__,
                                               torch=str(torch.__version__)))
    print(f"initial PPO-free policy: {before['total_passed']}/{before['total_trials']} "
          f"({', '.join(before['supportedSkills']) or 'no qualified skills'})", flush=True)
    env = Environments(spec, args.worlds, device, backend=args.backend, workers=args.workers,
                       seed=args.seed + start, modes=args.modes, reward=reward)
    config = PPOConfig(horizon=args.horizon, minibatch=args.minibatch, epochs=args.epochs)
    obs = env.observe()
    try:
        for update in range(start+1, start+args.updates+1):
            actor.train()
            obs, metrics = ppo_update(env, actor, opt, config, obs)
            if metrics["minibatches"] < 1:
                raise RuntimeError("PPO did not update any parameters; inspect KL/learning rate.")
            report = evaluate(spec, actor, episodes=args.eval_episodes,
                              seed=913, modes=args.modes, device=device, workers=args.workers)
            metrics.update(update=update, total_steps=update*args.worlds*args.horizon,
                           validation_passed=report["total_passed"], validation_total=report["total_trials"],
                           validation_score=report["score"], validation_skills=report["supportedSkills"])
            history.append(metrics)
            checkpoint(latest_path, spec, actor, opt, update, settings, report, history)
            score = (report["total_passed"], report["score"])
            if score > best:
                best = score
                checkpoint(best_path, spec, actor, opt, update, settings, report, history)
            atomic_json(args.out/"history.json", history)
            print(json.dumps(metrics, allow_nan=False), flush=True)
    finally:
        env.close()
    print("Saved latest.pt and best.pt; run export with the separate test seed.", flush=True)


def make_actor(args):
    # Read the control interval from a compatible local checkpoint; not a CLI guess.
    preliminary = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    spec = load_spec(args.robot, preliminary["spec"]["controlIntervalSteps"])
    data = load_checkpoint(args.checkpoint, spec)
    actor = ActorCritic(spec, data["settings"]["prior"])
    actor.load_state_dict(data["model"])
    actor.eval()
    return spec, data, actor


def export(args):
    import onnx
    import onnxruntime as ort

    torch.set_num_threads(args.torch_threads)
    spec, data, actor = make_actor(args)
    if data["update"] < 1 or not data["history"]:
        raise ValueError("A trained PPO checkpoint, not an initialized policy, is required.")
    report = evaluate(spec, actor, episodes=args.eval_episodes, seed=args.seed,
                      modes=data["settings"]["modes"], device="cpu", workers=args.workers)
    target = args.out
    target.mkdir(parents=True, exist_ok=True)
    stem = spec.robot + "-ppo"
    onnx_path = target / f"{stem}.onnx"
    dummy = torch.zeros((1, spec.obs_size), dtype=torch.float32)
    dummy[:, -1] = 1
    torch.onnx.export(actor, (dummy,), str(onnx_path), input_names=["observation"],
                      output_names=["controls"], opset_version=17, dynamo=False)
    onnx.checker.check_model(str(onnx_path))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(str(onnx_path), opts=options, providers=["CPUExecutionProvider"])
    maximum_error = 0.
    rng = torch.Generator().manual_seed(args.seed)
    # Evaluate varied phase and command on random bounded state; compare actual ONNX inference.
    with torch.no_grad():
        for _ in range(32):
            x = torch.randn((1, spec.obs_size), generator=rng).clamp(-3, 3)
            phase = 2*torch.pi*torch.rand(1, generator=rng)
            x[0, -2:] = torch.cat((phase.sin(), phase.cos()))
            expected = actor(x).numpy()
            actual = session.run(["controls"], {"observation": x.numpy()})[0]
            err = float(np.max(np.abs(expected-actual)))
            maximum_error = max(maximum_error, err)
            if not np.isfinite(actual).all() or err > 2e-5:
                raise ValueError(f"ONNX numerical parity failed (max error {err})")
            if np.any(actual < spec.minimum-1e-6) or np.any(actual > spec.maximum+1e-6):
                raise ValueError("ONNX controls exceeded actuator limits")
    # Closed-loop test must use the exact exported file, not only PyTorch.
    class OnnxActor(torch.nn.Module):
        def forward(self, obs):
            return torch.from_numpy(np.concatenate([
                session.run(["controls"], {"observation": row[None, :].numpy()})[0]
                for row in obs
            ], axis=0))
    onnx_report = evaluate(spec, OnnxActor(), episodes=args.eval_episodes, seed=args.seed,
                           modes=data["settings"]["modes"], device="cpu", workers=args.workers)
    # Skill qualification needs full passage through both engines on the held-out suite.
    skills = [s for s in report["supportedSkills"] if s in onnx_report["supportedSkills"]]
    manifest = spec.manifest()
    summary = (f"{onnx_report['total_passed']}/{onnx_report['total_trials']} trials on a held-out "
               "CPU MuJoCo simulation using exported ONNX; qualified skills: "
               + (", ".join(skills) or "none"))
    if "forward" not in skills and "stand" in skills:
        manifest["recommendedCommand"] = [0.0, 0.0, 0.0]
    manifest.update(modelFile=onnx_path.name, onnxSha256=hashlib.sha256(onnx_path.read_bytes()).hexdigest(),
                    supportedSkills=skills,
                    validation=dict(qualified=bool(skills), episodes=onnx_report["total_trials"], summary=summary))
    evidence = dict(checkpoint_update=data["update"], training_settings=data["settings"],
                    training_history=data["history"], selection_validation=data["report"],
                    holdout_pytorch=report, holdout_onnx=onnx_report, onnx_max_abs_control_error=maximum_error,
                    manifest=manifest, qualification="per skill, both suites passed all trials")
    atomic_json(target/f"{stem}.json", manifest)
    atomic_json(target/f"{stem}-evaluation.json", evidence)
    print(summary, flush=True)
    print(f"Artifacts: {onnx_path}, {target/f'{stem}.json'}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="mode", required=True)
    t = subs.add_parser("train")
    t.add_argument("--robot", choices=ROBOTS, required=True)
    t.add_argument("--out", type=Path, default=ROOT/".cache"/"locomotion")
    t.add_argument("--device", default="auto", help="cpu, cuda:0 or auto")
    t.add_argument("--backend", choices=["cpu", "warp"], default="cpu")
    t.add_argument("--worlds", type=int, default=16)
    t.add_argument("--workers", type=int, default=2)
    t.add_argument("--torch-threads", type=int, default=1)
    t.add_argument("--horizon", type=int, default=256)
    t.add_argument("--updates", type=int, default=10)
    t.add_argument("--epochs", type=int, default=4)
    t.add_argument("--minibatch", type=int, default=256)
    t.add_argument("--eval-episodes", type=int, default=4)
    t.add_argument("--lr", type=float, default=3e-4)
    t.add_argument("--seed", type=int, default=42)
    t.add_argument("--control-steps", type=int, default=4)
    t.add_argument("--scratch", action="store_true", help="Train without learned reference initialization.")
    t.add_argument("--modes", nargs="+", choices=list(command_modes(load_spec("biped"))), default=["forward", "stand"])
    for key, default in REWARD_DEFAULTS.items():
        t.add_argument("--reward-" + key, type=float, default=default)
    t.add_argument("--resume", type=Path)
    t.set_defaults(run=train)
    e = subs.add_parser("export")
    e.add_argument("--robot", choices=ROBOTS, required=True)
    e.add_argument("--checkpoint", type=Path, required=True)
    e.add_argument("--out", type=Path, required=True)
    e.add_argument("--seed", type=int, default=8251)
    e.add_argument("--eval-episodes", type=int, default=8)
    e.add_argument("--workers", type=int, default=2)
    e.add_argument("--torch-threads", type=int, default=1)
    e.set_defaults(run=export)
    args = parser.parse_args()
    for key in ("worlds", "horizon", "updates", "workers", "torch_threads", "epochs", "minibatch", "eval_episodes"):
        if hasattr(args, key) and getattr(args, key) < 1:
            parser.error(f"{key} must be positive")
    if args.mode == "export" and args.seed == 913:
        parser.error("Use a separate held-out seed, not the checkpoint selection seed 913.")
    args.run(args)


if __name__ == "__main__":
    main()
