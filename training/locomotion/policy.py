"""Learned periodic prior + closed-loop PPO residual; deterministic ONNX deployment."""
from __future__ import annotations

import math

import numpy as np
import torch
from torch import nn
from torch.distributions import Normal

from .env import command_modes, tensor

HARMONICS = 16
MODE_NAMES = ("forward", "back", "slideLeft", "slideRight", "left", "right")


def _leg(x, y, down, side):
    l1, l2 = math.hypot(.025, .32), .3365
    off = math.atan2(.025, .32)
    lateral = side * .1108
    r = math.sqrt(max(1e-8, down * down + y * y - lateral * lateral))
    d = math.hypot(r, x)
    a = math.atan2(y, down) - math.atan2(lateral, r)
    b = math.atan2(-x, r) + math.acos(np.clip((d * d + l1 * l1 - l2 * l2) / (2 * d * l1), -1, 1)) + off
    k = -math.acos(np.clip((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1)) - off
    return a, b, k


def _spot_prior(spec, mode, phase):
    if mode == "stand":
        return spec.neutral.copy()
    vx, vy, omega = command_modes(spec)[mode]
    vx += .098
    vy -= .036 * omega
    result = []
    for i in range(4):
        side, fore = (1 if i % 2 == 0 else -1), (1 if i < 2 else -1)
        p = (phase + (0 if side == fore else .5)) % 1
        f = np.clip((p - .59) / (1 - .59), 0, 1)
        ease = f**3 * (10 + f * (-15 + 6*f))
        slide = (.5 - p/.59 if p < .59 else ease-.5) * .59 * .42
        lift = .084 * math.sin(math.pi*f)**2
        result.extend(_leg(-.022 + slide * (vx-omega*side*.166),
                           side*.1108 + slide*(vy+omega*fore*.298), .432-lift, side))
    return np.asarray(result)


def expert_target(spec, mode, phase):
    """Private training-only reference; never called by the deployed neural actor."""
    if mode == "stand":
        return spec.neutral.copy()
    if spec.robot == "spot":
        return _spot_prior(spec, mode, phase)
    name = {"forward": "walk", "back": "walk", "slideLeft": "sidestep",
            "slideRight": "sidestep", "left": "turn", "right": "turn"}[mode]
    rows = np.asarray(spec.teacher[name]["ctrl"])
    index = (phase % 1) * len(rows)
    i = int(index)
    q = (1 - index + i) * rows[i] + (index-i) * rows[(i+1) % len(rows)]
    if mode in ("slideRight", "right"):
        if spec.robot == "biped":
            q = [-q[2], -q[3], -q[0], -q[1], q[5], q[4], -q[6]]
        else:
            q = [q[2], q[3], q[0], q[1]] + ([-q[4], -q[5]] if len(q) == 6 else [])
    if mode == "back":
        if spec.robot == "biped":
            q = [-q[0], q[1], -q[2], q[3], -q[4], -q[5], -q[6]]
        else:
            q = [-q[1], -q[0], -q[3], -q[2]] + ([-q[5], -q[4]] if len(q) == 6 else [])
    return np.clip(np.asarray(q), spec.minimum, spec.maximum)


class ActorCritic(nn.Module):
    def __init__(self, spec, use_prior=True):
        super().__init__()
        self.use_prior = use_prior
        self.nu = spec.model.nu
        self.register_buffer("neutral", tensor(spec.neutral, "cpu"))
        self.register_buffer("scales", tensor(spec.action_scales, "cpu"))
        self.register_buffer("minimum", tensor(spec.minimum, "cpu"))
        self.register_buffer("maximum", tensor(spec.maximum, "cpu"))
        self.register_buffer("cmd_normalized_limits", tensor(
            [1, spec.lateral_speed / spec.speed_scale, spec.turn_speed / 2], "cpu"))
        # Periodic features provide a learnable initialization but are not a table lookup:
        # coefficients are fitted once by least squares, then a proprioceptive residual
        # learns from reward. No reference gait files are used during inference.
        self.prior = nn.Linear(len(MODE_NAMES) * (2*HARMONICS+1), self.nu, bias=False)
        nn.init.zeros_(self.prior.weight)
        self.feedback = nn.Sequential(nn.Linear(spec.obs_size, 96), nn.Tanh(),
                                      nn.Linear(96, 64), nn.Tanh(), nn.Linear(64, self.nu))
        self.critic = nn.Sequential(nn.Linear(spec.obs_size, 96), nn.Tanh(),
                                    nn.Linear(96, 64), nn.Tanh(), nn.Linear(64, 1))
        nn.init.zeros_(self.feedback[-1].weight)
        nn.init.zeros_(self.feedback[-1].bias)
        self.log_std = nn.Parameter(torch.full((self.nu,), -3.5 if use_prior else -1.5))

    def features(self, obs):
        cmd = obs[:, -5:-2] / self.cmd_normalized_limits
        modes = torch.stack((cmd[:, 0].clamp(0, 1), (-cmd[:, 0]).clamp(0, 1),
                             cmd[:, 1].clamp(0, 1), (-cmd[:, 1]).clamp(0, 1),
                             cmd[:, 2].clamp(0, 1), (-cmd[:, 2]).clamp(0, 1)), dim=1)
        sin, cos = obs[:, -2], obs[:, -1]
        sins, coss = sin, cos
        harmonics = [torch.ones_like(sin)]
        for i in range(HARMONICS):
            if i:
                sins, coss = sins*cos + coss*sin, coss*cos - sins*sin
            harmonics.extend((sins, coss))
        h = torch.stack(harmonics, dim=1)
        return (modes.unsqueeze(2) * h.unsqueeze(1)).flatten(1)

    def mean(self, obs):
        raw = self.feedback(obs)
        if self.use_prior:
            return self.prior(self.features(obs)) + .15 * torch.tanh(raw)
        return raw

    def distribution(self, obs):
        return Normal(self.mean(obs), self.log_std.clamp(-5, .1).exp())

    def value(self, obs):
        return self.critic(obs).squeeze(-1)

    def controls(self, latent):
        return (self.neutral + latent.tanh() * self.scales).clamp(self.minimum, self.maximum)

    def forward(self, obs):
        return self.controls(self.mean(obs))

    @torch.no_grad()
    def warmstart(self, spec):
        # Fit Fourier coefficients to position-servo targets, with no use of future states.
        # Only the closed-loop residual is optimized by PPO after this initialization.
        n = max(512, round(spec.period / spec.model.opt.timestep) * 4)
        phase = np.linspace(0, 1, n, endpoint=False)
        h = np.stack([np.ones_like(phase)] + [
            f(2*np.pi*k*phase) for k in range(1, HARMONICS+1) for f in (np.sin, np.cos)
        ], axis=1)
        coeffs, errors = [], {}
        for mode in MODE_NAMES:
            refs = np.stack([expert_target(spec, mode, p) for p in phase])
            u = np.clip((refs-spec.neutral)/spec.action_scales, -.995, .995)
            latent = np.arctanh(u)
            coeff, *_ = np.linalg.lstsq(h, latent, rcond=None)
            actual = spec.neutral + np.tanh(h @ coeff) * spec.action_scales
            errors[mode] = float(np.sqrt(np.mean(np.square(actual-refs))))
            coeffs.append(coeff)
        self.prior.weight.copy_(tensor(np.concatenate(coeffs, axis=0).T, self.prior.weight.device))
        self.prior.weight.requires_grad_(False)
        return errors
