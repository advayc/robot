"""Command-conditioned MuJoCo environments shared by CPU and experimental CUDA backends."""
from __future__ import annotations

import hashlib
import json
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import mujoco as mj
import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[2]
ROBOTS = ("biped", "quad", "quad4", "spot")
REWARD_DEFAULTS = dict(linear=1.15, yaw=.55, upright=.8, height=.12, smoothness=.04, vertical=.015)


def reward_weights(values=None):
    """Validated weights for the PPO objective; termination and holdout gates stay fixed."""
    weights = REWARD_DEFAULTS.copy() if values is None else dict(values)
    if set(weights) != set(REWARD_DEFAULTS) or any(
        type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= 3
        for v in weights.values()
    ) or not any(weights[k] > 0 for k in ("linear", "yaw", "upright")):
        raise ValueError("Reward weights must be finite in 0..3 with a positive tracking/upright term.")
    return weights


@dataclass
class Spec:
    robot: str
    model: mj.MjModel
    xml: Path
    qpos0: np.ndarray
    qvel0: np.ndarray
    joint_names: list[str]
    qpos_indices: np.ndarray
    dof_indices: np.ndarray
    neutral: np.ndarray
    action_scales: np.ndarray
    minimum: np.ndarray
    maximum: np.ndarray
    period: float
    speed_scale: float
    lateral_speed: float
    turn_speed: float
    control_steps: int
    teacher: dict

    @property
    def dt(self):
        return self.model.opt.timestep * self.control_steps

    @property
    def obs_size(self):
        return 15 + 2 * self.model.nu

    @property
    def command_limits(self):
        return [self.speed_scale, self.lateral_speed, self.turn_speed]

    @property
    def digest(self):
        return hashlib.sha256(self.xml.read_bytes()).hexdigest()

    def manifest(self):
        return dict(
            schemaVersion=1,
            kind="robot-locomotion-policy",
            robot=self.robot,
            modelSha256=self.digest,
            nq=self.model.nq,
            nv=self.model.nv,
            nu=self.model.nu,
            jointNames=self.joint_names,
            qposIndices=self.qpos_indices.tolist(),
            dofIndices=self.dof_indices.tolist(),
            neutralHeight=float(self.qpos0[2]),
            neutralControls=self.neutral.tolist(),
            actionScales=self.action_scales.tolist(),
            controlMin=self.minimum.tolist(),
            controlMax=self.maximum.tolist(),
            controlIntervalSteps=self.control_steps,
            timestep=float(self.model.opt.timestep),
            period=self.period,
            speedScale=self.speed_scale,
            observationSize=self.obs_size,
            inputName="observation",
            outputName="controls",
            commandLimits=self.command_limits,
            recommendedCommand=[self.speed_scale, 0.0, 0.0],
        )


def load_spec(robot: str, control_steps: int = 4):
    if robot not in ROBOTS:
        raise ValueError(f"Unsupported simulation model: {robot}")
    if type(control_steps) is not int or not 1 <= control_steps <= 16:
        raise ValueError("control_steps must be an integer in 1..16")
    xml = ROOT / "public" / "robots" / f"{robot}.xml"
    model = mj.MjModel.from_xml_path(str(xml))
    data = mj.MjData(model)
    if model.nkey:
        mj.mj_resetDataKeyframe(model, data, 0)
    mj.mj_step(model, data, nstep=260 if robot == "spot" else 90)
    joints = model.actuator_trnid[:, 0]
    if (
        model.nq != model.nu + 7
        or model.nv != model.nu + 6
        or not np.all(model.actuator_ctrllimited)
        or not np.all(model.jnt_type[joints] == mj.mjtJoint.mjJNT_HINGE)
        or len(set(joints.tolist())) != model.nu
    ):
        raise ValueError("Model is incompatible with the position-actuated floating-base policy contract")
    neutral = data.ctrl.copy()
    low, high = model.actuator_ctrlrange.T.copy()
    scale = np.minimum(neutral - low, high - neutral)
    if robot == "spot":
        # Keep commands in the nominal simulation operating envelope.
        scale = np.minimum(scale, np.tile([.55, .9, .9], 4))
        period, speed, lateral, turn = .42, .65, .35, 1.35
        teacher = {}
    else:
        teacher = json.loads(xml.with_suffix(".json").read_text())
        period = len(teacher["walk"]["ctrl"]) * model.opt.timestep
        speed = teacher["walk"]["mean"][0] / period
        lateral = teacher["sidestep"]["mean"][1] / period
        turn = teacher["turn"]["mean"][2] / period
    if np.any(scale <= 0) or data.qpos[2] <= 0:
        raise ValueError("Invalid reset pose or action scales")
    return Spec(
        robot, model, xml, data.qpos.copy(), data.qvel.copy(),
        [mj.mj_id2name(model, mj.mjtObj.mjOBJ_JOINT, int(j)) for j in joints],
        model.jnt_qposadr[joints].copy(), model.jnt_dofadr[joints].copy(),
        neutral, scale, low, high, period, speed, lateral, turn, control_steps, teacher,
    )


def tensor(x, device):
    return torch.as_tensor(x, dtype=torch.float32, device=device)


def observation(spec, qpos, qvel, command, phase):
    """Policy ABI: see manifest; phase is seconds / period, world xy is yaw-neutral."""
    _, _, z, w, x, y, k = qpos[:, :7].unbind(1)
    yaw = torch.atan2(2 * (w * k + x * y), 1 - 2 * (y * y + k * k))
    c, s = yaw.cos(), yaw.sin()
    gravity = torch.stack((2 * (w * y - x * k), -2 * (y * k + w * x),
                           -1 + 2 * (x * x + y * y)), dim=1)
    velocity = torch.stack((c * qvel[:, 0] + s * qvel[:, 1],
                            -s * qvel[:, 0] + c * qvel[:, 1], qvel[:, 2]), dim=1)
    cmd = command / tensor([spec.speed_scale, spec.speed_scale, 2], qpos.device)
    angle = phase * (2 * math.pi)
    return torch.cat((
        ((z - spec.qpos0[2]) / spec.qpos0[2]).unsqueeze(1),
        gravity, velocity / spec.speed_scale, qvel[:, 3:6] / 3,
        (qpos[:, spec.qpos_indices] - tensor(spec.neutral, qpos.device))
        / tensor(spec.action_scales, qpos.device),
        qvel[:, spec.dof_indices] / 10, cmd, angle.sin().unsqueeze(1), angle.cos().unsqueeze(1),
    ), dim=1).clamp(-10, 10)


class CpuPhysics:
    def __init__(self, spec, worlds, workers, device):
        self.spec = spec
        self.device = device
        self.data = [mj.MjData(spec.model) for _ in range(worlds)]
        self.pool = ThreadPoolExecutor(max_workers=workers) if workers > 1 else None

    def state(self):
        return tensor(np.stack([d.qpos for d in self.data]), self.device), tensor(
            np.stack([d.qvel for d in self.data]), self.device
        )

    def reset(self, mask, qpos, qvel):
        ids = np.flatnonzero(mask.cpu().numpy())
        p, v = qpos.cpu().numpy(), qvel.cpu().numpy()
        for i in ids:
            d = self.data[i]
            mj.mj_resetData(self.spec.model, d)
            d.qpos[:] = p[i]
            d.qvel[:] = v[i]
            d.ctrl[:] = self.spec.neutral
            mj.mj_forward(self.spec.model, d)

    def step(self, controls):
        targets = controls.cpu().numpy()

        def advance(pair):
            d, action = pair
            d.ctrl[:] = action
            mj.mj_step(self.spec.model, d, nstep=self.spec.control_steps)
            # MuJoCo may automatically reset a divergent simulation; surface it
            # as a failed episode instead of counting a hidden reset as success.
            warnings = [mj.mjtWarning.mjWARN_BADQPOS, mj.mjtWarning.mjWARN_BADQVEL,
                        mj.mjtWarning.mjWARN_BADQACC, mj.mjtWarning.mjWARN_BADCTRL]
            return any(d.warning[int(w)].number for w in warnings)

        rows = zip(self.data, targets)
        failed = list(self.pool.map(advance, rows) if self.pool else map(advance, rows))
        return torch.tensor(failed, dtype=torch.bool, device=self.device)

    def close(self):
        if self.pool:
            self.pool.shutdown()


class WarpPhysics:
    """Opt-in CUDA-native batched physics; no silent CPU fallback."""
    def __init__(self, spec, worlds, device):
        if device.type != "cuda":
            raise RuntimeError("The Warp backend requires an explicit CUDA device")
        try:
            import mujoco_warp as mjw
            import warp as wp
        except ImportError as exc:
            raise RuntimeError("Install requirements-locomotion-warp.txt for this backend") from exc
        self.spec, self.device, self.wp, self.mjw = spec, device, wp, mjw
        self.wp_device = wp.get_device(f"cuda:{device.index or 0}")
        self.stream = wp.stream_from_torch(torch.cuda.current_stream(device))
        data = mj.MjData(spec.model)
        if spec.model.nkey:
            mj.mj_resetDataKeyframe(spec.model, data, 0)
        with wp.ScopedDevice(self.wp_device), wp.ScopedStream(self.stream):
            self.model = mjw.put_model(spec.model)
            self.data = mjw.put_data(spec.model, data, nworld=worlds, nconmax=128, njmax=512)
            self.qpos = wp.to_torch(self.data.qpos)
            self.qvel = wp.to_torch(self.data.qvel)
            self.controls = wp.to_torch(self.data.ctrl)
            self.capture = None

    def state(self):
        return self.qpos, self.qvel

    def reset(self, mask, qpos, qvel):
        wp, mjw = self.wp, self.mjw
        with wp.ScopedDevice(self.wp_device), wp.ScopedStream(self.stream):
            mask = mask.contiguous()
            mjw.reset_data(self.model, self.data, reset=wp.from_torch(mask))
            self.qpos[mask] = qpos[mask]
            self.qvel[mask] = qvel[mask]
            self.controls[mask] = tensor(self.spec.neutral, self.device)
            mjw.forward(self.model, self.data)

    def step(self, controls):
        wp, mjw = self.wp, self.mjw
        with wp.ScopedDevice(self.wp_device), wp.ScopedStream(self.stream):
            self.controls.copy_(controls)
            # Explicit eager stepping is a supported path and keeps failure modes visible.
            # CUDA graph optimization is separate from validation of the CPU policy ABI.
            for _ in range(self.spec.control_steps):
                mjw.step(self.model, self.data)
            failed = ~torch.isfinite(self.qpos).all(1) | ~torch.isfinite(self.qvel).all(1)
            if hasattr(self.data, "overflow"):
                overflow = wp.to_torch(self.data.overflow)
                # Overflow can be a global flag. Treat any as a configuration failure.
                if overflow.numel() and bool((overflow != 0).any().item()):
                    raise RuntimeError("MuJoCo Warp reported an overflow; inspect capacity/model stability")
            return failed

    def close(self):
        pass


def command_modes(spec):
    f, l, r = spec.command_limits
    return {"stand": [0, 0, 0], "forward": [f, 0, 0], "back": [-f, 0, 0],
            "slideLeft": [0, l, 0], "slideRight": [0, -l, 0],
            "left": [0, 0, r], "right": [0, 0, -r]}


class Environments:
    def __init__(self, spec, worlds, device, backend="cpu", workers=1, seed=0,
                 episode_seconds=4.0, randomize=True, modes=None, reward=None):
        self.spec, self.worlds, self.device = spec, worlds, torch.device(device)
        self.rng = torch.Generator(device=self.device).manual_seed(seed)
        self.episode_steps = max(1, math.ceil(episode_seconds / spec.dt))
        self.randomize = randomize
        self.reward = reward_weights(reward)
        commands = command_modes(spec)
        self.mode_names = list(modes or commands.keys())
        self.bank = tensor([commands[k] for k in self.mode_names], device)
        self.physics = (CpuPhysics(spec, worlds, workers, self.device)
                        if backend == "cpu" else WarpPhysics(spec, worlds, self.device))
        self.steps = torch.zeros(worlds, dtype=torch.long, device=device)
        self.command = torch.zeros((worlds, 3), device=device)
        self.previous = tensor(spec.neutral, device).repeat(worlds, 1)
        self.returns = torch.zeros(worlds, device=device)
        self.mode_ids = torch.zeros(worlds, dtype=torch.long, device=device)
        self.reset(torch.ones(worlds, dtype=torch.bool, device=device))

    def reset(self, mask, command=None):
        s = self.spec
        if not bool(mask.any()):
            return
        qpos = tensor(s.qpos0, self.device).repeat(self.worlds, 1)
        qvel = tensor(s.qvel0, self.device).repeat(self.worlds, 1)
        if self.randomize:
            # Random heading, small joint perturbations, and translational jitter; no terrain claim.
            yaw = 2 * math.pi * torch.rand(self.worlds, generator=self.rng, device=self.device) - math.pi
            qpos[:, 3:7] = torch.stack((torch.cos(yaw/2), yaw*0, yaw*0, torch.sin(yaw/2)), dim=1)
            qpos[:, s.qpos_indices] += .006 * torch.randn(
                (self.worlds, s.model.nu), generator=self.rng, device=self.device)
            qpos[:, :2] += .01 * torch.randn(
                (self.worlds, 2), generator=self.rng, device=self.device)
            # Settled velocities are tiny; initialize from rest in the randomized heading.
            qvel.zero_()
        self.physics.reset(mask, qpos, qvel)
        ids = torch.randint(len(self.bank), (self.worlds,), generator=self.rng, device=self.device)
        self.mode_ids[mask] = ids[mask]
        if command is None:
            self.command[mask] = self.bank[ids[mask]]
        else:
            self.command[mask] = tensor(command, self.device)
        self.steps[mask] = 0
        self.returns[mask] = 0
        self.previous[mask] = tensor(s.neutral, self.device)

    def observe(self):
        p, v = self.physics.state()
        return observation(self.spec, p, v, self.command, self.steps * self.spec.dt / self.spec.period)

    def advance(self, controls, auto_reset=True):
        s = self.spec
        controls = controls.clamp(tensor(s.minimum, self.device), tensor(s.maximum, self.device))
        failed = self.physics.step(controls)
        self.steps += 1
        p, v = self.physics.state()
        obs = self.observe()
        target = self.command / tensor([s.speed_scale, s.speed_scale, 2], self.device)
        linear_error = (obs[:, 4:6] - target[:, :2]).square().sum(1).clamp(max=25)
        yaw_error = (v[:, 5] / 2 - target[:, 2]).square().clamp(max=25)
        upright = (-obs[:, 3]).clamp(-1, 1)
        joint_delta = ((controls - self.previous) / tensor(s.action_scales, self.device)).square().mean(1)
        w = self.reward
        reward = (w["linear"] * torch.exp(-.32 * linear_error) + w["yaw"] * torch.exp(-yaw_error)
                  + w["upright"] * upright - w["height"] * obs[:, 0].square()
                  - w["smoothness"] * joint_delta - w["vertical"] * obs[:, 6].square())
        fallen = (upright < math.cos(0.95)) | (p[:, 2] < .55 * s.qpos0[2])
        terminal = failed | fallen | ~torch.isfinite(p).all(1) | ~torch.isfinite(v).all(1)
        reward = torch.where(terminal, torch.full_like(reward, -4), reward.nan_to_num(-4))
        timeout = self.steps >= self.episode_steps
        done = terminal | timeout
        self.previous.copy_(controls)
        self.returns += reward
        # Capture terminal observation before autoreset for time-limit bootstrapping.
        terminal_obs = obs.nan_to_num(0, posinf=0, neginf=0)
        info = dict(terminal=terminal, timeout=timeout, terminal_obs=terminal_obs,
                    returns=self.returns[done].detach().cpu().tolist(),
                    modes=self.mode_ids[done].detach().cpu().tolist())
        if auto_reset:
            self.reset(done)
        return self.observe().nan_to_num(0, posinf=0, neginf=0), reward, done, info

    def close(self):
        self.physics.close()
