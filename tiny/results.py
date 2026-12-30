"""Check archived simulations against the shipped controllers and summarize their results."""

from __future__ import annotations

import argparse
import json
from hashlib import sha256
from pathlib import Path
from statistics import median

from .reports import DATA, FRESH, FRESH_SEEDS, GAMES, GYM, audit, snippet
from .run import EXTRA, OPENING
from .search.extension import TESTS, pairs

BASE = Path(__file__).resolve().parent


def document(path):
    return json.loads(path.read_bytes())


def fingerprint(path, recorded):
    blob = path.read_bytes()
    if sha256(blob).hexdigest() != recorded:
        raise ValueError(f"Source and trial records differ for {path}")
    return len(blob)


def flight_stats(plays):
    """Check the full flight of each return, not only the frame near the strings."""
    turns = [r["flight"] for r in plays]
    assert all(r["returned"] and r["stable_flight"] and r["impacts"] == 1 for r in plays)
    assert all(
        t["extra_flips"] == 0
        and 0.005 <= t["first_nose_forward_s"] <= t["settled_within_10deg_s"] <= 0.25
        and 0 <= t["max_deviation_after_200ms_deg"] <= 10
        for t in turns
    )
    result = dict(trials=len(turns), extra_flips=sum(t["extra_flips"] for t in turns))
    for metric in ("first_nose_forward_s", "settled_within_10deg_s", "max_deviation_after_200ms_deg"):
        values = [t[metric] for t in turns]
        result[metric] = dict(min=min(values), median=median(values), max=max(values))
    return result


def check_batch(name, label, *, fresh=False):
    path = FRESH / f"{name}.json" if fresh else DATA / f"{label}.json"
    history = document(path)
    rows = audit(name, path)
    stats = document(
        FRESH / f"{name}-check.json" if fresh else DATA.parent / "equivalence" / f"{label}.json"
    )
    assert stats["sport"] == history["sport"] == name and stats["paired_trials"] == len(rows) > 0
    assert stats["policy_bytes"] == history["policy_bytes"] == len(snippet(name))
    assert stats["policy_sha256"] == history["policy_sha256"]
    assert stats["identical_metrics"] and stats["matching_qpos_frames"] >= len(rows)
    assert stats["matching_ticks"] > 0 and stats["matching_values"] > 0
    if name != "fetch":
        assert stats["differing_preclip_ticks"] == 0
    else:
        assert stats["comparison"] == "clipped action"
    assert (
        fingerprint(BASE / "reference" / f"{name}.py", stats["reference_sha256"])
        == stats["reference_bytes"]
    )
    if label == name:
        assert history["seed"] == OPENING[name][0]
    info = dict(
        label=label,
        seed=history["seed"],
        n=len(rows),
        passed=sum(row["active"]["passed"] for row in rows),
        verified_updates=stats["matching_ticks"],
        verified_positions=stats["matching_qpos_frames"],
        sampled_at=stats["sampled_at"],
        comparison=stats["comparison"],
        archive_sha256=sha256(path.read_bytes()).hexdigest(),
    )
    if name in GYM:
        info["environment"] = history["environment"]
        info["held"] = sum(row["active"]["held"] for row in rows)
        if name == "hand":
            moving = [item["active"] for item in rows if item["active"]["finger"] != "hold"]
            info.update(moving=len(moving), moving_held=sum(r["held"] for r in moving))
        elif name == "hammer":
            info["clean"] = sum(row["active"]["clean"] for row in rows)
    else:
        info["passive"] = sum(row["passive"]["passed"] for row in rows)
        if fresh:
            assert len(rows) == 128 and history["seed"] == stats["seed"] == FRESH_SEEDS[name]
            assert stats["active_passes"] == info["passed"] and stats["passive_passes"] == info["passive"]
        plays = [row["active"] for row in rows]
        if name == "basketball":
            from .basketball import RADIUS

            lead = [r["release"] - r["guide_off"] for r in plays if r["overhand"]]
            gap = [r["release_height"] - RADIUS - r["crown"] for r in plays if r["overhand"]]
            info.update(
                overhand=sum(r["overhand"] for r in plays),
                clean=sum(r["clean"] for r in plays),
                minimum_release_clearance_m=min(gap, default=None),
                guide_hand_lead_s=[min(lead), max(lead)] if lead else None,
            )
        elif name == "badminton":
            info.update(
                flight=flight_stats(plays),
                in_bounds=sum(r["returned"] for r in plays),
                minimum_net_clearance_m=min(
                    (r["clearance"] for r in plays if r["returned"]), default=None
                ),
                shoulder_or_other_limit_exceeded=sum(r["limit_excess"] > 0 for r in plays),
            )
    return info


def check_extension(name):
    base = document(DATA / f"{name}-extension.json")
    other = document(DATA / f"{name}-adapted.json")
    fresh = document(DATA / f"{name}-range.json")
    assert base["sport"] == other["sport"] == fresh["sport"] == name
    assert base["policy_sha256"] == other["original_sha256"] == sha256(snippet(name)).hexdigest()
    assert base["policy_bytes"] == len(snippet(name))
    assert other["policy_sha256"] == fresh["policy_sha256"]
    size = fingerprint(BASE / "variants" / f"{name}.py", other["policy_sha256"])
    assert size == other["policy_bytes"] == fresh["policy_bytes"]
    assert other["reference_sha256"] == fresh["reference_sha256"]
    fingerprint(BASE / "variants" / f"{name}_readable.py", other["reference_sha256"])
    assert base["pairs"] == other["pairs"] and base["seed"] == other["seed"] != fresh["seed"]
    expected = [case for pair in pairs(name, base["pairs"], base["seed"]) for case in pair]
    for record in (base, other):
        assert [row["case"] for row in record["trials"]] == expected
        assert record["passed"] == [
            sum(row["active"]["passed"] for row in record["trials"][j::2]) for j in range(2)
        ]
    assert base["trials"][::2] == other["trials"][::2]
    assert other["unchanged_base_ticks"] > 0
    for group, values in fresh["summary"].items():
        rows = [r for r in fresh["trials"] if r["group"] == group]
        assert values["passed"] == sum(r["active"]["passed"] for r in rows)
        assert len(rows) == values["n"]
    assert sum(v["n"] for v in fresh["summary"].values()) == len(fresh["trials"])
    field, low, high = TESTS[name]
    assert (base["field"], base["base"], base["extended"]) == (field, low, high)
    harder = [[row["active"] for row in record["trials"][1::2]] for record in (base, other)]
    # Keep the basic outcome and the stricter quality check separate.
    detail = {"median_center_error_m": [median(r["center_error"] for r in group) for group in harder]}
    if name == "basketball":
        detail["made"] = [sum(r["made"] for r in group) for group in harder]
        detail["clean"] = [sum(r["clean"] for r in group) for group in harder]
    else:
        from .search.arm_envelope import envelope

        detail["in_bounds"] = [sum(r["returned"] for r in group) for group in harder]
        detail["limit_exceeded"] = [sum(r["limit_excess"] > 0 for r in group) for group in harder]
        detail["flight"] = [flight_stats(group) for group in harder]
        detail["additional_flight"] = flight_stats([row["active"] for row in fresh["trials"]])
        detail["original_limit_flight"] = flight_stats([row["active"] for row in base["trials"][::2]])
        bounds = document(DATA / "badminton-arm-limits.json")
        assert bounds == json.loads(json.dumps(envelope(), allow_nan=False))
        detail["minimum_proven_arm_target_margin_rad"] = bounds["min_margin"]
    return dict(
        bytes=size,
        input=field,
        original_limit=low,
        new_limit=high,
        pairs=base["pairs"],
        original_passes=base["passed"],
        adapted_passes=other["passed"],
        unchanged_updates=other["unchanged_base_ticks"],
        at_new_limit_original_then_adapted=detail,
        additional_trials=fresh["summary"],
    )


def summarize(names, extra=True, extensions=True, *, fresh=False):
    tasks = {}
    runs = []
    for name in names:
        suffix = "-alternate" if name == "badminton" else "-extra"
        ids = [name] + ([name + suffix] if name in EXTRA and extra else [])
        batches = [check_batch(name, label) for label in ids]
        if fresh and name in GAMES:
            batch = check_batch(name, name + "-fresh", fresh=True)
            assert batch["seed"] not in {b["seed"] for b in batches}
            known = [row["case"] for tag in ids for row in audit(name, DATA / f"{tag}.json")]
            cases = [row["case"] for row in audit(name, FRESH / f"{name}.json")]
            assert all(case not in known and case not in cases[:i] for i, case in enumerate(cases))
            batches.append(batch)
        runs.extend(batches)
        tasks[name] = dict(
            bytes=len(snippet(name)), sha256=sha256(snippet(name)).hexdigest(), batches=batches
        )
        if name in TESTS and extensions:
            tasks[name]["range_test"] = check_extension(name)
        if name == "hand" and extensions:
            record = document(DATA / "hand-smaller.json")
            assert record["original_sha256"] == tasks[name]["sha256"]
            smaller = fingerprint(BASE / "variants/hand.py", record["policy_sha256"])
            assert smaller == record["policy_bytes"]
            tasks[name]["smaller"] = dict(bytes=smaller, results=record["summary"])
    g1 = [batch for batch in runs if "passive" in batch]
    totals = dict(
        active_bytes=sum(info["bytes"] for info in tasks.values()),
        paired_episodes=sum(r["n"] for r in runs),
        command_updates=sum(r["verified_updates"] for r in runs),
        position_samples=sum(r["verified_positions"] for r in runs),
        g1_trials=sum(r["n"] for r in g1),
        g1_passed=sum(r["passed"] for r in g1),
        g1_passive_passed=sum(r["passive"] for r in g1),
    )
    return dict(totals=totals, tasks=tasks)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tasks", nargs="*", metavar="task")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--primary", action="store_true", help="check only the original batches")
    mode.add_argument(
        "--fresh", action="store_true", help="also check the final 128 starts per sport drill"
    )
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if set(args.tasks) - set(GAMES + GYM):
        parser.error("Unknown task")
    if not __debug__:
        parser.error("Checks require Python assertions")
    summary = summarize(args.tasks or GAMES + GYM, not args.primary, not args.primary, fresh=args.fresh)
    if args.output:
        args.output.parent.mkdir(exist_ok=True, parents=True)
        args.output.write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n")
    for name, info in summary["tasks"].items():
        fields = [f"{b.get('held', b['passed'])}/{b['n']}" for b in info["batches"]]
        print(f"{name.ljust(14)} {info['bytes']:4} bytes    " + "    ".join(fields))
    print(summary["totals"])


if __name__ == "__main__":
    main()
