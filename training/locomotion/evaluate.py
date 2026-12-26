"""Held-out closed-loop simulation evaluation with predeclared capability gates."""
from __future__ import annotations

import math

import torch

from .env import Environments, command_modes


@torch.inference_mode()
def evaluate(spec, actor, *, episodes=6, seed=8251, modes=None, device="cpu", workers=1):
    actor.eval()
    mode_names = list(modes or command_modes(spec).keys())
    env = Environments(spec, episodes, device, workers=workers, seed=seed,
                       episode_seconds=spec.period*6, modes=mode_names)
    all_mask = torch.ones(episodes, dtype=torch.bool, device=device)
    result = {}
    control_ticks = round(spec.period*6/spec.dt)
    seconds = control_ticks * spec.dt
    try:
        for mode in mode_names:
            command = command_modes(spec)[mode]
            env.reset(all_mask, command)
            qpos, _ = env.physics.state()
            start = qpos.clone()
            yaw0 = torch.atan2(2*(start[:, 3]*start[:, 6] + start[:, 4]*start[:, 5]),
                               1-2*(start[:, 5]**2 + start[:, 6]**2))
            max_tilt = torch.zeros(episodes, device=device)
            terminal = torch.zeros(episodes, dtype=torch.bool, device=device)
            min_height = start[:, 2].clone()
            prev_yaw = yaw0.clone()
            yaw = torch.zeros_like(yaw0)
            obs = env.observe()
            for _ in range(control_ticks):
                controls = actor(obs)
                obs, _, _, info = env.advance(controls, auto_reset=False)
                terminal |= info["terminal"]
                max_tilt = torch.maximum(max_tilt, torch.acos((-obs[:, 3]).clamp(-1, 1)))
                pos = env.physics.state()[0]
                min_height = torch.minimum(min_height, pos[:, 2])
                current_yaw = torch.atan2(2*(pos[:, 3]*pos[:, 6]+pos[:, 4]*pos[:, 5]),
                                          1-2*(pos[:, 5]**2 + pos[:, 6]**2))
                turn_delta = current_yaw - prev_yaw
                yaw += torch.atan2(turn_delta.sin(), turn_delta.cos())
                prev_yaw = current_yaw
            final = env.physics.state()[0]
            dx, dy = (final[:, :2]-start[:, :2]).T
            forward = dx*yaw0.cos() + dy*yaw0.sin()
            left = -dx*yaw0.sin() + dy*yaw0.cos()
            safe = ~terminal & (max_tilt < .65) & (min_height > .65*spec.qpos0[2])
            if mode == "stand":
                accepted = safe & (torch.hypot(forward, left) <= .18*spec.qpos0[2]) & (yaw.abs() < .25)
                quality = -torch.hypot(forward, left)/spec.qpos0[2] - yaw.abs()
            elif mode in ("forward", "back"):
                target = command[0] * seconds
                ratio = forward / target
                accepted = safe & (ratio >= .55) & (ratio <= 1.45) & (
                    left.abs() <= max(.025, abs(target)*.38)) & (yaw.abs() < .50)
                quality = -(ratio-1).abs() - left.abs()/abs(target) - yaw.abs()
            elif mode in ("slideLeft", "slideRight"):
                target = command[1] * seconds
                ratio = left / target
                accepted = safe & (ratio >= .55) & (ratio <= 1.45) & (
                    forward.abs() <= max(.025, abs(target)*.38)) & (yaw.abs() < .50)
                quality = -(ratio-1).abs() - forward.abs()/abs(target) - yaw.abs()
            else:
                target = command[2] * seconds
                ratio = yaw / target
                drift = torch.hypot(forward, left)
                accepted = safe & (ratio >= .55) & (ratio <= 1.45) & (drift < .8*spec.qpos0[2])
                quality = -(ratio-1).abs()-drift/spec.qpos0[2]
            samples = [
                dict(forward_m=float(f), lateral_m=float(l), yaw_rad=float(y),
                     max_tilt_rad=float(t), min_height_m=float(h), fell=bool(d), pass_gate=bool(ok))
                for f, l, y, t, h, d, ok in zip(forward, left, yaw, max_tilt, min_height, terminal, accepted)
            ]
            result[mode] = dict(command=command, seconds=seconds, trials=episodes,
                                passed=int(accepted.sum()), qualified=bool(accepted.all()),
                                score=float((quality-3*(~safe)).mean()), samples=samples)
    finally:
        env.close()
    skills = [k for k,v in result.items() if v["qualified"]]
    return dict(seed=seed, episodes_per_skill=episodes, tests=result, supportedSkills=skills,
                total_trials=episodes*len(result), total_passed=sum(v["passed"] for v in result.values()),
                score=sum(v["score"] for v in result.values())/len(result))
