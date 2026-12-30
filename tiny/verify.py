"""Compare each compact and readable policy at every control tick of saved episodes."""

import argparse
import json
import sys
from hashlib import sha256
from importlib import import_module
from pathlib import Path

import numpy as np

from .reports import DATA, GAMES, GYM, audit, snippet


def verify(name, n=None, data=None, *, states=True):
    game = import_module("tiny." + name)
    code = snippet(name)
    compact = import_module("tiny.policies." + name)
    reference = import_module("tiny.reference." + name)
    source = Path(reference.__file__).read_bytes()
    trials = audit(name, data)[:n]
    assert trials
    digest = sha256()
    pose_digest = sha256()
    frames = 0
    ticks = values = raw_diff = 0
    gym = name in GYM
    env = None if name == "basketball" else game.make()

    def check(t, *args):
        nonlocal ticks, values, raw_diff
        if gym:
            before = np.asarray(reference.f(t, *args), dtype="<f8")
            raw = compact.f(t, *args)
            after = np.asarray(raw, dtype="<f8")
            assert before.shape == after.shape == env.action_space.shape
            if name == "fetch":
                # The unmodified Gymnasium step clips both outputs at its input.
                raw_diff += int(before.tobytes() != after.tobytes())
                lo, hi = env.action_space.low, env.action_space.high
                before = np.clip(before, lo, hi)
                after = np.clip(after, lo, hi)
        else:
            after, *rest = args
            assert after.shape == (29,)
            before = after.copy()
            reference.f(t, before, *rest)
            compact.f(t, after, *rest)
        if before.tobytes() != after.tobytes():
            raise AssertionError((name, trial, t, np.flatnonzero(before != after), before - after))
        digest.update(after.tobytes())
        ticks += 1
        values += after.size
        if gym:
            # Give the environment the original action and let it do its own clipping.
            return raw

    try:
        for trial, entry in enumerate(trials):
            case = entry["case"]
            model = game.make(case) if name == "basketball" else env
            if states:
                got, compact_track, *_ = game.run(model, case, policy=check, record=True)
                # Run a second world from the same reset. This catches any
                # state changes outside the in-place motor target vector.
                other, reference_track, *_ = game.run(model, case, policy=reference.f, record=True)
                if got != other:
                    raise AssertionError((name, trial, "Independent score mismatch"))
                u = np.ascontiguousarray(compact_track, dtype="<f8")
                v = np.ascontiguousarray(reference_track, dtype="<f8")
                if u.shape != v.shape or u.tobytes() != v.tobytes():
                    raise AssertionError((name, trial, "Independent joint trajectory mismatch"))
                if not np.isfinite(u).all():
                    raise AssertionError((name, trial, "Invalid joint trajectory"))
                pose_digest.update(u)
                frames += len(u)
            else:
                got = game.run(model, case, policy=check)
            if json.loads(json.dumps(got, allow_nan=False)) != entry["active"]:
                raise AssertionError((name, trial, "Different replay metrics", got))
            if (trial + 1) % (128 if gym else 16) == 0:
                print(name, trial + 1, "replays,", ticks, "matching control ticks", flush=True)
    finally:
        if gym:
            env.close()

    assert snippet(name) == code and Path(reference.__file__).read_bytes() == source
    result = dict(
        sport=name,
        paired_trials=len(trials),
        matching_ticks=ticks,
        matching_values=values,
        comparison="clipped action" if name == "fetch" else "raw command",
        differing_preclip_ticks=raw_diff,
        identical_metrics=True,
        command_sha256=digest.hexdigest(),
        policy_bytes=len(code),
        policy_sha256=sha256(code).hexdigest(),
        reference_bytes=len(source),
        reference_sha256=sha256(source).hexdigest(),
    )
    if states:
        result.update(
            matching_qpos_frames=frames,
            qpos_sha256=pose_digest.hexdigest(),
            sampled_at="environment steps" if name in ("fetch", "hand") else "physics steps",
        )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="task")
    parser.add_argument("--n", type=int, help="stop after the first N test cases")
    parser.add_argument("--out", type=Path, default=DATA.parent / "equivalence")
    parser.add_argument(
        "--extra", action="store_true", help="also compare the alternate archived batches"
    )
    parser.add_argument(
        "--commands-only", action="store_true", help="skip the independent trajectory replay"
    )
    args = parser.parse_args()
    if sys.flags.optimize:
        parser.error("Verification requires Python assertions")
    if args.n is not None and args.n < 1:
        parser.error("Choose at least one test")
    args.out.mkdir(exist_ok=True, parents=True)
    for name in args.tasks or GAMES + GYM:
        if name not in GAMES + GYM:
            parser.error("Unknown task " + name)
        sets = [name]
        if args.extra and name in ("basketball", "setshot", "hand"):
            sets.append(name + "-extra")
        if args.extra and name == "badminton":
            sets.append("badminton-alternate")
        for label in sets:
            result = verify(name, args.n, DATA / (label + ".json"), states=not args.commands_only)
            suffix = "" if args.n is None else f"-{args.n}"
            path = args.out / f"{label}{suffix}.json"
            path.write_text(json.dumps(result, indent=2) + "\n")
            print(path, result["matching_ticks"], "ticks matched", flush=True)


if __name__ == "__main__":
    main()
