"""Paired full-episode evaluations of the two standing G1 drills.

Use the package from repo root. For example
    python -m tiny.search.soccer_dodge_audit dodgeball --n 128
"""

import argparse
import hashlib
import importlib
import json
from pathlib import Path

import mujoco
import numpy as np

from tiny.soccer import ARENA


def check_hardware(model):
    """Catch changes to the free root, joint limits, body masses, or servos."""
    base = mujoco.MjModel.from_xml_path(str(ARENA / "g1-basketball-dribble.xml"))
    assert model.nu == 29 and model.jnt_type[0] == mujoco.mjtJoint.mjJNT_FREE
    assert model.opt.timestep == base.opt.timestep
    for field in (
        "actuator_gainprm",
        "actuator_biasprm",
        "actuator_ctrlrange",
        "actuator_forcerange",
        "dof_armature",
        "dof_damping",
        "dof_frictionloss",
        "jnt_range",
    ):
        np.testing.assert_array_equal(getattr(model, field), getattr(base, field))
    for body_id in range(1, model.body("sports_ball").id):
        body = model.body(body_id)
        original = base.body(body.name)
        np.testing.assert_array_equal(body.mass, original.mass)
        np.testing.assert_array_equal(body.inertia, original.inertia)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sport", choices=("dodgeball", "soccer"))
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.n < 1:
        parser.error("--n must be positive")

    sport = importlib.import_module("tiny." + args.sport)
    source = Path(importlib.import_module("tiny.policies." + args.sport).__file__)
    code = source.read_bytes()
    seed = args.seed
    if seed is None:
        seed = {"dodgeball": 3154690, "soccer": 5172406}[args.sport]
    model = sport.make()
    check_hardware(model)
    rows = []
    for case in sport.cases(n=args.n, seed=seed):
        active = sport.run(model, case)
        passive = sport.run(model, case, passive=True)
        rows.append(dict(case=case, active=active, passive=passive))
        if len(rows) % 16 == 0:
            print(
                len(rows),
                "trials,",
                sum(row["active"]["passed"] for row in rows),
                "successful",
                flush=True,
            )
    if source.read_bytes() != code:
        raise RuntimeError("Controller changed during the audit, rerun it")

    first = rows[0]
    repeat, trace = sport.run(model, first["case"], record=True)
    assert repeat == first["active"] and trace.shape[1] == model.nq
    assert np.isfinite(trace).all()
    assert np.max(abs(np.linalg.norm(trace[:, 3:7], axis=1) - 1)) < 1e-7
    assert np.max(abs(np.linalg.norm(trace[:, 39:43], axis=1) - 1)) < 1e-7

    stats = {
        name: {metric: sum(r[name][metric] for r in rows) for metric in ("passed", "recovered")}
        for name in ("active", "passive")
    }
    audit = dict(
        sport=args.sport,
        seed=seed,
        n=args.n,
        policy_bytes=len(code),
        policy_sha256=hashlib.sha256(code).hexdigest(),
        mujoco=mujoco.__version__,
        dt=model.opt.timestep,
        repeat_agrees=True,
        summary=stats,
        trials=rows,
    )
    out = args.output or Path("artifacts/tiny/data") / (args.sport + ".json")
    out.parent.mkdir(exist_ok=True, parents=True)
    out.write_text(json.dumps(audit, allow_nan=False, indent=2) + "\n")
    print(out, len(code), "bytes", stats)


if __name__ == "__main__":
    main()
