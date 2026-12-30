"""Repeat a test at the top of the original range and ten percent beyond it."""

import argparse
import json
from hashlib import sha256
from importlib import import_module
from pathlib import Path

import mujoco
import numpy as np

from ..reports import DATA, snippet

# Keep the other inputs fixed within each pair, including the height of the feed.
N = 128
SEED = 581410
TESTS = {
    "basketball": ("distance", 2.10, 2.31),
    "badminton": ("v", 10.60, 11.66),
}


def pairs(name, n, seed):
    rng = np.random.default_rng(seed)
    field, low, high = TESTS[name]
    if name == "basketball":
        common = [dict(offset=xyz.tolist()) for xyz in rng.uniform(-0.002, 0.002, (n, 3))]
    else:
        z0 = 2.09 + (180 / low - 8.2) / low
        common = [
            dict(y=float(y), z=float(z0 + dz)) for y, dz in rng.uniform([-0.4, -0.1], [-0.2, 0.1], (n, 2))
        ]
    return [({**case, field: low}, {**case, field: high}) for case in common]


def evaluate(name, n=N, seed=SEED):
    task = import_module("tiny." + name)
    code = snippet(name)
    field, low, high = TESTS[name]
    models = (
        [task.make({"distance": d}) for d in (low, high)] if name == "basketball" else [task.make()] * 2
    )
    trials = []
    counts = [0, 0]
    for i, pair in enumerate(pairs(name, n, seed)):
        for j, case in enumerate(pair):
            active = task.run(models[j], case)
            counts[j] += int(active["passed"])
            trials.append(dict(case=case, active=active, pair=i, extended=bool(j)))
        if (i + 1) % 8 == 0:
            print(name, i + 1, "pairs", counts, flush=True)
    assert code == snippet(name)
    return dict(
        sport=name,
        seed=seed,
        n=2 * n,
        field=field,
        base=low,
        extended=high,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        mujoco=mujoco.__version__,
        passed=counts,
        pairs=n,
        trials=trials,
    )


def adapted(name):
    """Retest frozen starts and check the new controller against its readable version."""
    task = import_module("tiny." + name)
    base = import_module("tiny.policies." + name)
    variant = import_module("tiny.variants." + name)
    readable = import_module("tiny.variants." + name + "_readable")
    code = Path(variant.__file__).read_bytes()
    ref = Path(readable.__file__).read_bytes()
    previous = json.loads((DATA / (name + "-extension.json")).read_bytes())
    assert previous["policy_sha256"] == sha256(snippet(name)).hexdigest()
    field, low, high = TESTS[name]
    models = (
        [task.make({"distance": d}) for d in (low, high)] if name == "basketball" else [task.make()] * 2
    )
    ticks = unchanged = 0
    digest = sha256()

    def check(t, target, *args):
        nonlocal ticks, unchanged
        original = target.copy()
        before = target.copy()
        readable.f(t, before, *args)
        variant.f(t, target, *args)
        assert target.tobytes() == before.tobytes()
        digest.update(target.tobytes())
        ticks += 1
        if not j:
            base.f(t, original, *args)
            assert original.tobytes() == target.tobytes()
            unchanged += 1

    counts = [0, 0]
    trials = []
    for row in previous["trials"]:
        j = int(row["extended"])
        case = row["case"]
        assert case[field] == (low, high)[j]
        got = task.run(models[j], case, policy=check)
        if not j:
            assert json.loads(json.dumps(got, allow_nan=False)) == row["active"]
        trials.append({**row, "active": got})
        counts[j] += int(got["passed"])
        if len(trials) % 16 == 0:
            print(name, len(trials) // 2, "adapted pairs", counts, flush=True)
    assert Path(variant.__file__).read_bytes() == code and Path(readable.__file__).read_bytes() == ref
    return dict(
        previous,
        trials=trials,
        passed=counts,
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        reference_sha256=sha256(ref).hexdigest(),
        matching_ticks=ticks,
        unchanged_base_ticks=unchanged,
        command_sha256=digest.hexdigest(),
        original_sha256=previous["policy_sha256"],
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("name", choices=TESTS)
    p.add_argument(
        "--adapted", action="store_true", help="replay the paired starts with the range adjustment"
    )
    args = p.parse_args()
    data = adapted(args.name) if args.adapted else evaluate(args.name)
    DATA.mkdir(parents=True, exist_ok=True)
    path = DATA / (args.name + ("-adapted.json" if args.adapted else "-extension.json"))
    path.write_text(json.dumps(data, indent=1, allow_nan=False) + "\n")
    print(path, data["passed"])


if __name__ == "__main__":
    main()
