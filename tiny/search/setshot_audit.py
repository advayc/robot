"""Replay the set shot and matched passive controls at 500 Hz.

Run from the repository root with python -m tiny.search.setshot_audit.
"""

import argparse
import hashlib
import json
from itertools import product
from pathlib import Path

import mujoco as mj
import numpy as np

from tiny import setshot
from tiny.policies import setshot as policy


def check_reset(m):
    """Inspect the gravity settle separately from the perturbed trials."""
    assert m.nu == 29 and m.neq == 0 and m.opt.timestep == 0.002
    assert m.jnt_type[0] == m.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE
    np.testing.assert_array_equal(m.opt.gravity, [0, 0, -9.81])
    np.testing.assert_array_equal(m.body("sports_hoop").pos, [setshot.HOOP_X, 0, setshot.HEIGHT])
    assert m.body("sports_ball").mass[0] == 0.62 and m.geom("sports_ball").size[0] == 0.12
    d = setshot.grip(m)
    ball, floor, head, palms, metal, _, _ = setshot.geometry(m)
    bilateral = 0
    head_min = wrist_min = 1.0
    for _ in range(setshot.SETTLE_STEPS):
        mj.mj_step(m, d)
        head_min = min(head_min, mj.mj_geomDistance(m, d, head, ball, head_min, None))
        for housing in metal:
            gap = mj.mj_geomDistance(m, d, housing, ball, wrist_min, None)
            wrist_min = min(wrist_min, gap)
        hands = set()
        for a, b in d.contact.geom:
            if floor in (a, b):
                continue
            assert ball in (a, b) and a + b - ball in palms
            hands.add(a + b - ball)
        bilateral += len(hands) == 2
    q, v, home = setshot.ready(m)
    for measured, saved in ((d.qpos, q), (d.qvel, v), (d.ctrl, home)):
        np.testing.assert_array_equal(measured, saved)
    assert wrist_min > 0 and head_min > 0
    return dict(
        steps=setshot.SETTLE_STEPS,
        duration_s=m.opt.timestep * setshot.SETTLE_STEPS,
        bilateral_ticks=bilateral,
        min_head_gap_m=head_min,
        min_wrist_gap_m=wrist_min,
        ball_xyz_m=q[36:39].tolist(),
        ball_velocity_mps=v[35:38].tolist(),
        root_speed_mps=float(np.linalg.norm(v[:3])),
    )


def stress_cases():
    """All six single-axis endpoints and the eight corners of the offset box."""
    axes = np.eye(3)
    for xyz in np.r_[axes, -axes, list(product([-1, 1], repeat=3))] * setshot.AMOUNT:
        yield dict(zip(("dx", "dy", "dz"), map(float, xyz)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--seed", type=int, default=setshot.SEED)
    parser.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/setshot.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")

    source = Path(policy.__file__)
    code = source.read_bytes()
    model = setshot.make()
    reset = check_reset(model)
    nominal = setshot.run(model, dict(dx=0.0, dy=0.0, dz=0.0))
    rows = []
    for case in setshot.cases(n=args.n, seed=args.seed):
        active = setshot.run(model, case)
        passive = setshot.run(model, case, passive=True)
        rows.append(dict(case=case, active=active, passive=passive))
        if len(rows) % 16 == 0:
            successes = sum(row["active"]["passed"] for row in rows)
            print(len(rows), "trials,", successes, "successful", flush=True)

    stress = [dict(case=case, active=setshot.run(model, case)) for case in stress_cases()]
    repeat, trace = setshot.run(model, rows[0]["case"], record=True)
    assert repeat == rows[0]["active"]
    assert trace.shape == (1 + round(setshot.DURATION / model.opt.timestep), model.nq)
    assert np.isfinite(trace).all()
    for part in (slice(3, 7), slice(39, 43)):
        np.testing.assert_allclose(np.linalg.norm(trace[:, part], axis=1), 1, atol=1e-7)
    if source.read_bytes() != code:
        raise RuntimeError("The controller changed during the audit. Rerun it.")

    summary = {
        name: {
            key: sum(row[name][key] for row in rows) for key in ("passed", "made", "clean", "recovered")
        }
        for name in ("active", "passive")
    }
    audit = dict(
        sport="setshot",
        seed=args.seed,
        n=args.n,
        policy_bytes=len(code),
        policy_sha256=hashlib.sha256(code).hexdigest(),
        mujoco=mj.__version__,
        dt=model.opt.timestep,
        repeat_agrees=True,
        parameters=dict(
            preload_steps=policy.N,
            min_support_threshold_N=1e-5,
            grip_m=setshot.AMOUNT,
            hoop_x_m=setshot.HOOP_X,
            height_m=setshot.HEIGHT,
            duration_s=setshot.DURATION,
            reset_window_s=setshot.RESET_WINDOW,
        ),
        summary=summary,
        reset=reset,
        nominal=nominal,
        stress=stress,
        trials=rows,
    )
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(audit, allow_nan=False, indent=2) + "\n")
    print(args.output, len(code), "bytes", summary)


if __name__ == "__main__":
    main()
