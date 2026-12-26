"""Fit short, rest-to-rest joint trajectories by shooting them through MuJoCo.

Only actuators are controlled. The free joint is never overwritten during a
rollout. Later decisions can correct residual drift at each stride boundary.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cma
import mujoco as mj
import mujoco.rollout as mr
import numpy as np
from scipy.interpolate import CubicSpline

ROOT = Path(__file__).resolve().parents[1]
TIMESTEP = 0.0025
KNOTS = 9
TASKS = dict(
    walk=(0.043, 0.0, 0.0),
    turn=(0.0, 0.0, 0.68),
    adjust=(0.0, 0.0, 0.168),
    curve=(0.036, 0.0, 0.20),
    sidestep=(0.0, 0.023, 0.0),
    creep=(0.014, 0.0, 0.0),
    trim=(0.0, 0.0, 0.058),
)


def start(robot, task):
    """Prior from the Arduino diagonal-pair and alternating weight shifts."""
    phase = np.linspace(0, 2 * np.pi, KNOTS)[1:-1]
    turn = task in ("turn", "adjust", "trim")
    if robot == "biped":
        h = (0.24 if task in ("adjust", "trim", "creep") else 0.36) * np.cos(phase)
        s = (0.18 if task in ("adjust", "trim", "creep") else 0.24) * np.sin(phase)
        if task == "sidestep":
            return np.array(
                [s * 0, 0.23 * (1 - np.cos(phase)), s * 0, -0.16 * (1 - np.cos(phase + 1.4))]
            ).T
        return np.stack([-h if turn else h, 1.1 * s + 0.65 * abs(s), h, 1.1 * s - 0.65 * abs(s)], axis=1)
    amp = 0.15 if task in ("trim", "creep") else 0.30
    f = amp * np.sin(phase)
    g = -amp * np.sin(phase - 0.58)
    if robot == "quad4":
        return np.stack([f, g, -g if turn else g, -f if turn else f], axis=1)
    a = (0.10 if task == "trim" else 0.25) * (1 - np.cos(phase)) if turn else np.zeros_like(f)
    return np.stack([f, g, g, f, a, -a], axis=1)


def controls(x, robot, ticks, coast):
    n = len(x)
    joints = 6 if robot == "quad" else 4
    nodes = np.zeros((n, KNOTS, joints))
    nodes[:, 1:-1] = np.reshape(x, (n, KNOTS - 2, joints))
    spl = CubicSpline(np.linspace(0, ticks, KNOTS), nodes, axis=1, bc_type="clamped")
    u = spl(np.arange(ticks + coast).clip(max=ticks))
    if robot == "biped":
        swing = 0.7 * (u[:, :, 0] + u[:, :, 2]) * 0.5
        u = np.concatenate(
            [u, -swing[:, :, None], swing[:, :, None], np.zeros_like(swing[:, :, None])], axis=-1
        )
    return u


class Simulation:
    def __init__(self, robot, threads):
        self.robot = robot
        self.m = m = mj.MjModel.from_xml_path(str(ROOT / f"public/robots/{robot}.xml"))
        self.data = [mj.MjData(m) for _ in range(threads)]
        self.init = np.empty(mj.mj_stateSize(m, mj.mjtState.mjSTATE_FULLPHYSICS))
        d = mj.MjData(m)
        mj.mj_step(m, d, nstep=90)
        mj.mj_getState(m, d, self.init, mj.mjtState.mjSTATE_FULLPHYSICS)
        assert m.opt.timestep == TIMESTEP

    def measure(self, u, repeats=3):
        n, ticks, _ = u.shape
        st, _ = mr.rollout(
            self.m, self.data, self.init, np.tile(u, (1, repeats, 1)), persistent_pool=True, chunk_size=2
        )
        x, y, z, w, i, j, k = st[:, :, 1:8].transpose(2, 0, 1)
        yaw = np.unwrap(np.arctan2(2 * (w * k + i * j), 1 - 2 * (j * j + k * k)), axis=1)
        tilt = 2 * np.arcsin(np.sqrt(i * i + j * j).clip(0, 1))
        end = np.stack(
            [x[:, ticks - 1 :: ticks], y[:, ticks - 1 :: ticks], yaw[:, ticks - 1 :: ticks]], axis=-1
        )
        delta = np.diff(end, axis=1, prepend=np.zeros((n, 1, 3)))
        th = (end - delta)[:, :, 2]
        dx, dy = delta[:, :, 0].copy(), delta[:, :, 1].copy()
        delta[:, :, 0] = np.cos(th) * dx + np.sin(th) * dy
        delta[:, :, 1] = np.cos(th) * dy - np.sin(th) * dx
        vel = st[:, ticks - 1 :: ticks, self.m.nq + 1 : self.m.nq + 7]
        return (
            delta,
            tilt.max(axis=1),
            np.max(
                np.linalg.norm(vel[:, :, :3], axis=-1) + 0.042 * np.linalg.norm(vel[:, :, 3:], axis=-1),
                axis=1,
            ),
            st,
        )

    def cost(self, u, task, repeats):
        target = np.array(TASKS[task])
        if self.robot.startswith("quad"):
            target[0] *= 1.8
            target[2] *= 0.75
        scale = np.array([0.017, 0.010, 0.10])
        if task == "trim":
            scale[:] = [0.004, 0.004, 0.022]
        if task == "creep":
            scale[:] = [0.006, 0.006, 0.04]
        if task == "sidestep":
            scale[0:2] = [0.01, 0.012]
        if task in ["turn", "adjust"]:
            scale[:] = [0.012, 0.012, 0.18 if task == "turn" else 0.055]
        delta, tilt, speed, st = self.measure(u, repeats)
        loss = np.linalg.norm((delta - target) / scale, axis=-1)
        v = np.abs(np.diff(u, axis=1)) / TIMESTEP
        acc = np.diff(u, n=2, axis=1) / TIMESTEP**2
        # Discourage high speeds, flight, body sway and sliding at rest.
        penalty = 12 * (tilt - 0.21).clip(min=0) + tilt * 0.7 + 15 * speed
        penalty += 0.17 * (v.max(axis=(1, 2)) - 10).clip(min=0) + 0.002 * np.sqrt(
            (acc * acc).mean(axis=(1, 2))
        )
        penalty += 8 * (np.abs(u).max(axis=(1, 2)) - 0.62).clip(min=0)
        penalty += 1.2 * (np.abs(st[:, :, self.m.nq + 7 :]).max(axis=(1, 2)) - 15).clip(min=0)
        return np.mean(loss, axis=1) + 0.5 * np.max(loss, axis=1) + penalty


def optimise(sim, task, epochs, seed):
    robot = sim.robot
    ticks = 204 if robot == "biped" else 172
    coast = 64 if robot == "biped" else 48
    prior = start(robot, task)
    opt = cma.CMAEvolutionStrategy(prior.ravel(), 0.064, dict(popsize=24, seed=seed, verbose=-9))
    for gen in range(epochs):
        xs = opt.ask()
        u = controls(xs, robot, ticks, coast)
        cost = sim.cost(u, task, 3)
        opt.tell(xs, cost)
        if gen % 20 == 0:
            print(task, gen, round(opt.result.fbest, 3), flush=True)
    best = opt.result.xbest
    trajectory = controls([best], robot, ticks, coast)
    delta, tilt, speed, _ = sim.measure(trajectory, 12)
    print(
        task,
        "mean",
        np.round(delta.mean(axis=1), 5),
        "std",
        np.round(delta.std(axis=1), 5),
        "max lean",
        np.round(np.degrees(tilt), 1),
        "speed",
        speed,
        flush=True,
    )
    return dict(
        ticks=ticks,
        coast=coast,
        knots=best.tolist(),
        mean=delta[0].mean(axis=0).tolist(),
        ctrl=trajectory[0].round(8).tolist(),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("robot", choices=["biped", "quad", "quad4"])
    parser.add_argument("--tasks", nargs="+", default=list(TASKS))
    parser.add_argument("--epochs", type=int, default=126)
    parser.add_argument("--seed", type=int, default=93)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--out", type=Path, default=ROOT / ".cache")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    sim = Simulation(args.robot, args.threads)
    for task in args.tasks:
        gait = optimise(sim, task, args.epochs, args.seed)
        (args.out / f"{args.robot}-{task}.json").write_text(json.dumps(gait))
