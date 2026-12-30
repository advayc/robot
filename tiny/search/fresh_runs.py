"""Test the frozen sports controllers on new starts and check each independent replay."""

import argparse
import json
import subprocess
import sys

from ..reports import FRESH, FRESH_SEEDS, GAMES, audit
from ..run import audit_command
from ..verify import verify


def run(task):
    seed = FRESH_SEEDS[task]
    destination = FRESH / (task + ".json")
    option = "--out" if task == "badminton" else "--output"
    print(task, "independent starts", seed, flush=True)
    subprocess.run(
        [
            sys.executable,
            "-u",
            "-m",
            *audit_command(task),
            "--n",
            "128",
            "--seed",
            str(seed),
            option,
            str(destination),
        ],
        check=True,
    )
    rows = audit(task, destination)
    assert len(rows) == 128
    passes, passive = [sum(row[key]["passed"] for row in rows) for key in ("active", "passive")]
    print(task, "independent results", passes, "active", passive, "passive", flush=True)
    replay = verify(task, data=destination)
    replay.update(seed=seed, active_passes=passes, passive_passes=passive)
    (FRESH / f"{task}-check.json").write_text(json.dumps(replay, indent=2) + "\n")
    print(task, "same trajectories", replay["paired_trials"], flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="sport")
    args = parser.parse_args()
    if set(args.tasks) - set(GAMES):
        parser.error("Choose from " + ", ".join(GAMES))
    if not __debug__:
        parser.error("Keep assertions enabled")
    FRESH.mkdir(exist_ok=True, parents=True)
    for task in args.tasks or GAMES:
        run(task)


if __name__ == "__main__":
    main()
