"""Fit a phase-conditioned joint trajectory from a demonstration of selected poses."""

from __future__ import annotations

from functools import lru_cache

import mujoco
import numpy as np
from sources import ROOT

CENTERS = 48
SAMPLES = 129
MAX_JOINTS = 18


@lru_cache
def configuration(robot, channels):
    if robot not in ("biped", "quad", "spot", "arms"):
        raise ValueError("Unknown robot")
    name = "quad4" if robot == "quad" and channels == 4 else robot
    m = mujoco.MjModel.from_xml_path(str(ROOT / f"public/robots/{name}.xml"))
    indices = m.actuator_trnid[:, 0]
    joints = [m.joint(i).name for i in indices]
    neutral = m.key_ctrl[0].copy() if m.nkey else np.zeros(m.nu)
    return joints, neutral, m.jnt_range[indices].copy()


def validate(robot, d):
    if not isinstance(d, dict) or not isinstance(d.get("joints"), list):
        raise ValueError("The movement needs a joint list.")
    joints, neutral, limits = configuration(robot, len(d["joints"]))
    if d["joints"] != joints or not np.allclose(d.get("neutral", []), neutral, atol=1e-6):
        raise ValueError(f"Wrong joint order or neutral pose for {robot}.")
    poses = d.get("poses")
    if not isinstance(poses, list) or not 1 <= len(poses) <= 10:
        raise ValueError("Use 1 to 10 poses.")
    changed = False
    for p in poses:
        if not 0.35 <= float(p["seconds"]) <= 2.5:
            raise ValueError("Each transition takes 0.35 to 2.5 seconds.")
        q = np.asarray(p["targets"], dtype=float)
        if (
            q.shape != neutral.shape
            or not np.isfinite(q).all()
            or (q < limits[:, 0] - 1e-6).any()
            or (q > limits[:, 1] + 1e-6).any()
        ):
            raise ValueError("A target exceeds this robot's joint limits.")
        changed = changed or bool(np.max(np.abs(q - neutral)) > 0.0004)
    if not changed:
        raise ValueError("At least one joint should move.")


def basis(phase):
    x = np.exp(-0.5 * ((phase[:, None] * (CENTERS - 1) - np.arange(CENTERS)) / 0.88) ** 2)
    return x / x.sum(1, keepdims=True)


def fit(robot, d):
    """Regularized normalized radial basis regression. See src/model/movement.ts."""
    validate(robot, d)
    neutral = np.asarray(d["neutral"], dtype=np.float64)
    poses = [*d["poses"], {"targets": neutral, "seconds": 0.85}]
    positions = np.vstack([neutral] + [p["targets"] for p in poses])
    edges = np.cumsum([0.0] + [p["seconds"] for p in poses])
    phase = np.linspace(0.0, 1.0, 257)
    t = phase * edges[-1]
    i = np.searchsorted(edges[1:-1], t)
    u = np.clip((t - edges[i]) / (0.82 * (edges[i + 1] - edges[i])), 0, 1)
    weight = (u**3 * (10 - 15 * u + 6 * u**2))[:, None]
    target = positions[i] + weight * (positions[i + 1] - positions[i]) - neutral
    x = basis(phase)
    w = np.linalg.solve(x.T @ x + 0.0005 * np.eye(CENTERS), x.T @ target)
    fitted = basis(np.linspace(0.0, 1.0, SAMPLES)) @ w + neutral
    y = np.clip(fitted, positions.min(0), positions.max(0)).astype(np.float32)
    return float(edges[-1]), y
