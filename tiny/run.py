"""Run the exact controllers on fresh simulator resets or rebuild the trial archives."""

import argparse
import json
import runpy
import subprocess
import sys
from importlib import import_module
from pathlib import Path

from .reports import DATA, GAMES, GYM, HOOPS

# The same seed and zero-based trial as the full code card in each film.
OPENING = {
    "basketball": (430286, 33),
    "badminton": (728164, 94),
    "setshot": (38219043, 81),
    "baseball": (431620, 75),
    "dodgeball": (3154690, 25),
    "soccer": (5172406, 110),
    "volleyball": (741623, 75),
    "tabletennis": (730000, 110),
    "fetch": (710000, 664),
    "hand": (792200, 749),
    "hammer": (812400, 872),
}

EXTRA = {
    "badminton": ("--seed", "832947", "--alternate"),
    "basketball": ("--seed", "873821", "--output", str(DATA / "basketball-extra.json")),
    "setshot": ("--seed", "79437085", "--output", str(DATA / "setshot-extra.json")),
    "hand": ("--seed", "637200", "--n", "2048", "--out", str(DATA / "hand-extra.json")),
}


def audit_command(name):
    if name in GYM:
        return ["tiny." + name]
    if name in ("soccer", "dodgeball"):
        return ["tiny.search.soccer_dodge_audit", name]
    return ["tiny.search." + name + "_audit"]


def evaluate(name, extra):
    args = audit_command(name)
    for more in [()] + ([EXTRA[name]] if extra and name in EXTRA else []):
        subprocess.run([sys.executable, "-m", *args, *more], cwd=DATA.parents[2], check=True)


def play(name, *, seed=None, index=None, passive=False, source=None):
    game = import_module("tiny." + name)
    original_seed, opening = OPENING[name]
    if index is None:
        index = opening if seed is None else 0
    if seed is None:
        seed = original_seed
    kwargs = {}
    if source:
        policy = runpy.run_path(str(source))
        if name in HOOPS and policy.get("N") != import_module("tiny.policies." + name).N:
            raise ValueError("This grip test needs the same number of preload ticks")
        kwargs["policy"] = policy["f"]
    if name in GYM:
        case = seed + index
        env = game.make()
        try:
            row = game.run(env, case, **kwargs)
        finally:
            env.close()
    else:
        case = list(game.cases(index + 1, seed))[-1]
        model = game.make(case) if name == "basketball" else game.make()
        row = game.run(model, case, passive=passive, **kwargs)
    return dict(task=name, seed=seed, index=index, case=case, active=not passive, metrics=row)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="task", help=", ".join(OPENING))
    parser.add_argument("--trial", type=int, help="zero-based trial number")
    parser.add_argument(
        "--seed", type=int, help="new randomization seed, defaults to trial zero with this seed"
    )
    parser.add_argument("--policy", type=Path, help="execute a local Python file defining f for one task")
    parser.add_argument(
        "--passive", action="store_true", help="keep the starting targets for a sports drill"
    )
    parser.add_argument(
        "--audit", action="store_true", help="rebuild all primary reports for these tasks"
    )
    parser.add_argument("--extra", action="store_true", help="include the extra trial sets in the audit")
    args = parser.parse_args()
    tasks = args.tasks or list(OPENING)
    if set(tasks) - OPENING.keys():
        parser.error("Choose from " + ", ".join(OPENING))
    if sys.flags.optimize:
        parser.error("The simulator checks require Python assertions")
    if args.policy and len(tasks) != 1:
        parser.error("--policy requires exactly one task name")
    if args.trial is not None and args.trial < 0:
        parser.error("--trial is zero-based")
    if args.seed is not None and args.seed < 0:
        parser.error("--seed must be non-negative")
    if args.passive and any(n in GYM for n in tasks):
        parser.error("Passive controls are available for " + ", ".join(GAMES))
    if args.extra and not args.audit:
        parser.error("--extra applies only to --audit")
    if args.audit and (args.policy or args.seed is not None or args.trial is not None or args.passive):
        parser.error(
            "The fixed audit uses the project controllers and seeds. Omit individual trial options."
        )
    for name in tasks:
        if args.audit:
            evaluate(name, args.extra)
        else:
            result = play(
                name, seed=args.seed, index=args.trial, source=args.policy, passive=args.passive
            )
            print(json.dumps(result, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
