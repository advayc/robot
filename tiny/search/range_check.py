"""Fresh starts, corners and intermediate distances for the two extended controllers."""

import argparse
import itertools
import json
from hashlib import sha256
from importlib import import_module
from pathlib import Path

import mujoco
import numpy as np

from ..reports import DATA
from .extension import TESTS, pairs

SEEDS = {"badminton": 916024718, "basketball": 733304609}


def boundary(name):
    """Keep height and lane fixed as speed rises. Include all eight grip corners."""
    if name == "basketball":
        for x in (2.115, 2.132, 2.16, 2.18, 2.20, 2.225, 2.26, 2.29, 2.31):
            for pos in itertools.product((-0.002, 0.002), repeat=3):
                yield dict(distance=x, offset=list(pos))
    else:
        lo, hi = TESTS[name][1:]
        z0 = 2.09 + (180 / lo - 8.2) / lo
        for speed in (10.601, 10.81, 11.0, 11.2, 11.4, 11.55, 11.64, hi):
            for lane, dz in itertools.product((-0.4, -0.2), (-0.1, 0.1)):
                yield dict(v=speed, y=lane, z=z0 + dz)


def stress(name, count=128):
    seed = SEEDS[name]
    field, low, high = TESTS[name]
    extra = import_module("tiny.variants." + name)
    human = import_module("tiny.variants." + name + "_readable")
    task = import_module("tiny." + name)
    policy = Path(extra.__file__).read_bytes()
    readable = Path(human.__file__).read_bytes()
    rand = np.random.default_rng(seed + 1)
    groups = {
        "endpoint": [case for _, case in pairs(name, count, seed)],
        "between": [
            {**case, field: float(rand.uniform(low, high))} for _, case in pairs(name, count, seed + 2)
        ],
        "corners": list(boundary(name)),
    }
    summary = {}
    cases = []
    totals = 0
    matched = sha256()

    def check(t, u, *obs):
        nonlocal totals
        orig = u.copy()
        extra.f(t, u, *obs)
        human.f(t, orig, *obs)
        if orig.tobytes() != u.tobytes():
            raise AssertionError(f"{name} target mismatch at {t}")
        totals += 1
        matched.update(u.tobytes())
        targets.append(u.copy())

    model = task.make({"distance": high}) if name == "basketball" else task.make()
    for group, starts in groups.items():
        items = []
        for case in starts:
            if name == "basketball" and case["distance"] != model.body("sports_hoop").pos[0]:
                model = task.make(case)
            targets = []
            row, poses = task.run(model, case, record=True, policy=check)
            actuators = np.array(targets)
            lo, hi = model.actuator_ctrlrange.T
            joints = poses[:, 7:36]

            def margin(a):
                return float(min((a - lo).min(), (hi - a).min()))

            episode = dict(
                group=group,
                case=case,
                active=row,
                target_margin=margin(actuators),
                joint_margin=margin(joints),
            )
            items.append(episode)
            if len(items) % 16 == 0 or len(items) == len(starts):
                print(
                    name,
                    group,
                    len(items),
                    sum(r["active"]["passed"] for r in items),
                    "passed",
                    flush=True,
                )
        err = [r["active"]["center_error"] for r in items if r["active"]["center_error"] is not None]
        summary[group] = dict(
            n=len(items),
            passed=sum(r["active"]["passed"] for r in items),
            min_target_margin=min(r["target_margin"] for r in items),
            min_joint_margin=min(r["joint_margin"] for r in items),
            center_error_median=float(np.median(err)) if err else None,
            center_error_max=max(err, default=None),
        )
        cases.extend(items)
    assert Path(extra.__file__).read_bytes() == policy and Path(human.__file__).read_bytes() == readable
    return dict(
        sport=name,
        n=len(cases),
        seed=seed,
        policy_bytes=len(policy),
        policy_sha256=sha256(policy).hexdigest(),
        reference_sha256=sha256(readable).hexdigest(),
        mujoco=mujoco.__version__,
        matching_ticks=totals,
        command_sha256=matched.hexdigest(),
        summary=summary,
        trials=cases,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", choices=TESTS)
    game = parser.parse_args().name
    result = stress(game)
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / (game + "-range.json")).write_text(json.dumps(result, indent=1, allow_nan=False) + "\n")
    print(result["summary"])
