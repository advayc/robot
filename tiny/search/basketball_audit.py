"""Randomized overhand jump shots, fixed-grip controls and endpoint checks."""

import argparse
import json
from hashlib import sha256
from itertools import product
from pathlib import Path

import mujoco as mj
import numpy as np

from .. import basketball as game
from ..policies import basketball as policy


def validate_lab():
    m = game.make()
    old = mj.MjModel.from_xml_path(str(game.MODEL))
    assert m.body("sports_ball").mass[0] == 0.62
    assert m.jnt_type[0] == m.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE and m.neq == 0
    for field in (
        "geom_size",
        "geom_friction",
        "body_mass",
        "body_inertia",
        "actuator_gainprm",
        "actuator_biasprm",
        "actuator_forcerange",
        "actuator_ctrlrange",
        "jnt_range",
    ):
        np.testing.assert_array_equal(getattr(old, field), getattr(m, field))
    np.testing.assert_array_equal(m.opt.gravity, [0, 0, -9.81])
    q, v = game.ready(m)
    ready, speed, forces = game.preload(m)
    return dict(
        ball=q[36:39].tolist(),
        velocity=v[35:38].tolist(),
        seconds=2,
        squeeze_seconds=game.PRELOAD * game.DT,
        preload_min_n=forces.tolist(),
        preloaded_ball=ready[36:39].tolist(),
        preloaded_velocity=speed[35:38].tolist(),
        root_speed=float(np.linalg.norm(v[:6])),
    )


def endpoints():
    for distance in (1.45, 1.75, 2.10):
        m = game.make(dict(distance=distance))
        for offset in [(0.0, 0.0, 0.0), *product((-0.002, 0.002), repeat=3)]:
            case = dict(distance=distance, offset=list(offset))
            yield dict(case=case, active=game.run(m, case))


def summary(trials):
    active = [item["active"] for item in trials]
    result = {
        k: sum(a[k] for a in active) for k in ("passed", "made", "grip", "clean", "overhand", "recovered")
    }
    result["passive_makes"] = sum(item["passive"]["made"] for item in trials)
    for key in (
        "center_error",
        "apex",
        "release_height",
        "hand_behind",
        "metal_gap",
        "head_gap",
        "foot_drift",
        "peak_rate",
        "final_speed",
        "airtime",
        "pads",
    ):
        samples = [a[key] for a in active if a[key] is not None]
        if samples:
            result[key] = np.percentile(samples, [0, 50, 100]).tolist()
    for key, samples in (
        ("backspin_rad_s", [-a["spin"][1] for a in active]),
        ("guide_lead_s", [a["release"] - a["guide_off"] for a in active]),
        ("above_helmet_m", [a["release_height"] - game.RADIUS - a["crown"] for a in active]),
    ):
        result[key] = np.percentile(samples, [0, 50, 100]).tolist()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=430286)
    parser.add_argument("--n", type=int, default=128)
    parser.add_argument("--output", type=Path, default=Path("artifacts/tiny/data/basketball.json"))
    args = parser.parse_args()
    if args.n < 1:
        parser.error("Choose at least one test shot")
    path = Path(policy.__file__)
    code = path.read_bytes()
    start = validate_lab()
    trials = []
    for case in game.cases(args.n, args.seed):
        m = game.make(case)
        active = game.run(m, case)
        passive = game.run(m, case, passive=True)
        trials.append(dict(case=case, active=active, passive=passive))
        if not active["passed"]:
            print("Miss", case, active, flush=True)
        if len(trials) % 8 == 0:
            print(len(trials), sum(r["active"]["passed"] for r in trials), "passes", flush=True)
    first = trials[0]
    repeat, q = game.run(game.make(first["case"]), first["case"], record=True)
    assert repeat == first["active"] and q.shape == (game.STEPS + 1, 43)
    stress = list(endpoints())
    assert path.read_bytes() == code
    result = dict(
        sport="basketball",
        seed=args.seed,
        n=args.n,
        mujoco=mj.__version__,
        dt=game.DT,
        reset=start,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        repeat_agrees=True,
        summary=summary(trials),
        trials=trials,
        endpoints=stress,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, allow_nan=False, indent=1) + "\n")
    print(args.output, result["summary"], "endpoints", sum(a["active"]["passed"] for a in stress))


if __name__ == "__main__":
    main()
