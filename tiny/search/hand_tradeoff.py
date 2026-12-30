"""Measure what the smaller, affine HandReach policy gives up on the same targets."""

import json
from hashlib import sha256
from pathlib import Path

from .. import hand
from ..reports import DATA, audit, snippet
from ..variants import hand as affine


def main():
    env = hand.make()
    code = Path(affine.__file__).read_bytes()
    summary = {}
    cases = []
    try:
        for label in ("hand", "hand-extra"):
            data = audit("hand", DATA / (label + ".json"))
            rows = []
            for trial in data:
                baseline = trial["active"]
                short = hand.run(env, trial["case"], policy=affine.f)
                assert short["start"] == baseline["start"] and short["goal"] == baseline["goal"]
                rows.append(
                    dict(
                        seed=trial["case"],
                        finger=short["finger"],
                        held=short["held"],
                        final=short["passed"],
                        error=short["error"],
                        original_held=baseline["held"],
                    )
                )
                if len(rows) % 256 == 0:
                    print(label, len(rows), sum(r["held"] for r in rows), flush=True)
            summary[label] = dict(
                n=len(rows),
                primary=sum(r["original_held"] for r in rows),
                smaller=sum(r["held"] for r in rows),
                lost=sum(r["original_held"] and not r["held"] for r in rows),
                gained=sum(r["held"] and not r["original_held"] for r in rows),
            )
            cases.extend(rows)
    finally:
        env.close()
    assert Path(affine.__file__).read_bytes() == code
    report = dict(
        sport="hand",
        policy_sha256=sha256(code).hexdigest(),
        policy_bytes=len(code),
        original_sha256=sha256(snippet("hand")).hexdigest(),
        summary=summary,
        trials=cases,
    )
    (DATA / "hand-smaller.json").write_text(json.dumps(report, indent=1, allow_nan=False) + "\n")
    print(summary)


if __name__ == "__main__":
    main()
