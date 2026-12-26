"""A physical basketball shot environment: one motor, free ball and solid hoop.

All ball movement after reset comes from MuJoCo contact/gravity. The task is
intentionally a narrow shooting-machine skill, not whole-body humanoid play.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import hashlib
import math

import mujoco as mj
import numpy as np

XML = Path(__file__).resolve().parents[2] / "public" / "arena" / "basketball.xml"
DISTANCE_MIN = 2.2
DISTANCE_MAX = 3.0
HOOP_Z = 2.15
CLEARANCE = .29 - .013 - .12
ARM_STOP = .38
STEPS = 1500


@dataclass(frozen=True)
class Shot:
    distance: float
    power: float
    contact: bool
    scored: bool
    crossing_error: float | None
    peak_height: float
    reward: float
    steps: int
    valid: bool


def digest() -> str:
    return hashlib.sha256(XML.read_bytes()).hexdigest()


def context(distance: float) -> float:
    if not math.isfinite(distance) or not DISTANCE_MIN <= distance <= DISTANCE_MAX:
        raise ValueError("Hoop distance is outside the supported interval (2.2–3.0 m)")
    return (distance - 2.6) / .4


def policy_power(coefficients, distance: float) -> float:
    x = context(distance)
    coeff = np.asarray(coefficients, dtype=float)
    if coeff.shape != (3,) or not np.isfinite(coeff).all():
        raise ValueError("Expected three finite polynomial coefficients")
    return float(np.clip(coeff @ np.array([1., x, x*x]), 0., 1.))


def valid_shot(distance, power):
    context(float(distance))
    if not math.isfinite(power) or not 0 <= power <= 1:
        raise ValueError("Motor power must lie in [0, 1]")


def summarize(distance, power, contact, crossing_error, peak_height, steps, valid):
    scored = bool(valid and contact and crossing_error is not None and crossing_error <= CLEARANCE)
    if not valid or not contact:
        reward = -3.0
    elif crossing_error is None:
        reward = -1.0 - max(0., HOOP_Z - peak_height)
    else:
        # Dense shaping by physical crossing error, plus a discrete basket bonus.
        reward = 2.0 * scored - min(float(crossing_error), 3.0)
    return Shot(float(distance), float(power), bool(contact), scored,
                None if crossing_error is None else float(crossing_error),
                float(peak_height), float(reward), int(steps), bool(valid))


class CpuBasketball:
    """Reference environment; one episode has a single motor-power decision."""
    def __init__(self):
        self.model = mj.MjModel.from_xml_path(str(XML))
        self.data = mj.MjData(self.model)
        self.paddle = self.model.geom("paddle").id
        self.ball = self.model.geom("basketball").id
        self.motor = self.model.actuator("shot_motor").id
        self.arm = int(self.model.jnt_qposadr[self.model.joint("arm_slide").id])
        self.ball_pos = int(self.model.jnt_qposadr[self.model.joint("ball_free").id])
        self.hoop = int(self.model.body_mocapid[self.model.body("hoop").id])

    @property
    def metadata(self):
        return {"backend": "cpu-mujoco", "mujoco": mj.__version__, "device": "cpu"}

    def rollout(self, distance: float, power: float) -> Shot:
        valid_shot(distance, power)
        m, d = self.model, self.data
        mj.mj_resetData(m, d)
        d.mocap_pos[self.hoop] = (distance, 0., HOOP_Z)
        mj.mj_forward(m, d)
        prev = d.qpos[self.ball_pos:self.ball_pos+3].copy()
        peak = float(prev[2])
        error = None
        contact = stopped = False
        valid = True
        for i in range(1, STEPS+1):
            stopped |= d.qpos[self.arm] >= ARM_STOP
            d.ctrl[self.motor] = 0. if stopped else power
            mj.mj_step(m, d)
            if not contact:
                contact = any(
                    c.dist <= 0. and {c.geom1, c.geom2} == {self.paddle, self.ball}
                    for c in d.contact[:d.ncon])
            pos = d.qpos[self.ball_pos:self.ball_pos+3].copy()
            valid = np.isfinite(pos).all() and abs(d.time - i*m.opt.timestep) < 1e-5
            if not valid:
                break
            peak = max(peak, float(pos[2]))
            if prev[2] > HOOP_Z >= pos[2]:
                fraction = (prev[2]-HOOP_Z)/(prev[2]-pos[2])
                xy = prev[:2] + fraction * (pos[:2]-prev[:2])
                error = math.hypot(xy[0]-distance, xy[1])
                break
            # A floor landing ends the attempt, even if the ball could bounce.
            if pos[2] <= .1205 and pos[2] < prev[2]:
                break
            prev = pos
        valid = bool(valid and not any(w.number for w in d.warning))
        return summarize(distance, power, contact, error, peak, i, valid)

    def batch(self, distances, powers):
        if len(distances) != len(powers):
            raise ValueError("Expected paired distances and powers")
        return [self.rollout(float(x), float(a)) for x, a in zip(distances, powers)]
