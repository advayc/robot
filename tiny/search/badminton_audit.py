"""Paired active/idle trials with the identical settled posture and calibrated contact model."""

import argparse
import json
from hashlib import sha256
from pathlib import Path

import mujoco as mj
import numpy as np

from .. import badminton as game
from ..policies import badminton as controller


def check(m):
    lab = mj.MjModel.from_xml_path(str(game.ARENA / "g1-badminton.xml"))
    assert m.nu == 29 and m.neq == 0 and m.opt.timestep == 0.0005
    assert m.jnt_type[0] == m.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE
    assert np.array_equal(m.opt.gravity, [0, 0, -9.81])
    for field in (
        "body_mass",
        "body_inertia",
        "actuator_ctrlrange",
        "actuator_forcerange",
        "actuator_gainprm",
    ):
        np.testing.assert_array_equal(getattr(m, field), getattr(lab, field))
    assert m.body("sports_racket").mass[0] == 0.088
    assert m.body("sports_shuttle").mass[0] == 0.005
    assert np.allclose(m.body("sports_racket").quat, game.GRIP)
    n = m.geom("net")
    assert np.isclose(n.pos[2] + n.size[2], game.NET)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--n", default=128, type=int)
    parser.add_argument("--seed", default=728164, type=int)
    parser.add_argument("--alternate", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.n < 1:
        parser.error("Need at least one feed")
    m = game.make()
    check(m)
    path = Path(controller.__file__)
    code = path.read_bytes()
    feed = game.original_cases if args.alternate else game.cases
    name = "badminton-alternate" if args.alternate else "badminton"
    trials = []
    for case in feed(args.n, args.seed):
        row = game.run(m, case)
        idle = game.run(m, case, passive=True)
        trials.append(dict(case=case, active=row, passive=idle))
        if len(trials) % 8 == 0 or not row["passed"]:
            print(name, len(trials), sum(r["active"]["passed"] for r in trials), "passed", flush=True)
            if not row["passed"]:
                print(case, row, flush=True)
    first = trials[0]
    repeat, q = game.run(m, first["case"], record=True)
    assert repeat == first["active"] and np.isfinite(q).all() and len(q) == 9201
    assert path.read_bytes() == code
    rows = [r["active"] for r in trials]
    summary = {field: sum(r[field] for r in rows) for field in ("passed", "returned", "recovered")}
    summary["passive"] = sum(r["passive"]["passed"] for r in trials)
    for field in (
        "clearance",
        "center_error",
        "racket_speed",
        "foot_drift",
        "peak_rate",
        "min_pads",
        "final_speed",
    ):
        v = [r[field] for r in rows if r[field] is not None]
        if v:
            summary[field] = np.percentile(v, [0, 50, 100]).tolist()
    report = dict(
        sport="badminton",
        n=args.n,
        seed=args.seed,
        distribution=feed.__name__,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        summary=summary,
        trials=trials,
    )
    out = args.out or Path("artifacts/tiny/data") / (name + ".json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, allow_nan=False, indent=1) + "\n")
    print(out, summary)


if __name__ == "__main__":
    main()
