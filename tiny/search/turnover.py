"""Measure the 3D angle between the cork and flight direction on the filmed return."""

import argparse
import json
import math
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch

import mujoco as mj
import numpy as np

from .. import badminton as game
from ..reports import DATA, snippet
from ..run import OPENING


def prior_drag(d, sid, _):
    """Historical control for this experiment only, using the previous step's pose."""
    x, y, z = d.qvel[35:38]
    k = -0.001 * math.sqrt(x * x + y * y + z * z)
    fx, fy, fz = x * k, y * k, z * k
    nx, ny, nz = d.xmat[sid, 2::3]
    wx, wy, wz = d.cvel[sid, :3]
    d.xfrc_applied[sid] = [
        fx,
        fy,
        fz,
        0.045 * (ny * fz - nz * fy) - 0.000002 * wx,
        0.045 * (nz * fx - nx * fz) - 0.000002 * wy,
        0.045 * (nx * fy - ny * fx) - 0.000002 * wz,
    ]


def measure(m, case, force):
    with patch.object(game, "drag", force):
        row, q = game.run(m, case, record=True)
    assert row["returned"] and row["recovered"] and row["impacts"] == 1
    dt = m.opt.timestep
    start = round(row["contact"] / dt)
    stop = round(row["land_time"] / dt) - 1
    samples = q[start:stop, 36:43]
    delta = np.diff(samples[:, :3], axis=0)
    unit = delta / np.linalg.norm(delta, axis=1)[:, None]
    cork = np.empty_like(unit)
    for out, quat in zip(cork, samples[:-1, 3:], strict=True):
        mj.mju_rotVecQuat(out, np.array([0.0, 0.0, -1.0]), quat)
    cosine = (unit * cork).sum(axis=1)
    angle = np.degrees(np.arccos(cosine.clip(-1, 1)))
    # Independently check the reported flips using the sign of the dot product.
    past = np.arange(len(angle)) * dt >= 0.005
    flips = int(((cosine[:-1] > 0) & (cosine[1:] <= 0) & past[:-1]).sum())
    assert flips == row["flight"]["extra_flips"]
    return dict(
        contact_s=row["contact"],
        landing_s=row["land_time"],
        flight=row["flight"],
        angle_degrees=angle.round(5).tolist(),
    )


def compare():
    seed, trial = OPENING["badminton"]
    case = game.cases(trial + 1, seed)[trial]
    m = game.make()
    before = measure(m, case, prior_drag)
    after = measure(m, case, game.drag)
    assert before["flight"]["extra_flips"] > 0 == after["flight"]["extra_flips"]
    assert after["flight"]["settled_within_10deg_s"] <= 0.2
    return dict(
        seed=seed,
        trial=trial,
        case=case,
        policy_sha256=sha256(snippet("badminton")).hexdigest(),
        step_ms=1000 * m.opt.timestep,
        prior=before,
        corrected=after,
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output", type=Path, default=DATA / "turnover.json")
    args = p.parse_args()
    data = compare()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, indent=1, allow_nan=False) + "\n")
    for key in ("prior", "corrected"):
        print(key, data[key]["flight"])


if __name__ == "__main__":
    main()
