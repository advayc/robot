"""Reproduce the initial or refined ground-ball trials in MuJoCo."""

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from soccer.ground_ball import GroundBall

probe = GroundBall(calibrated=False)
OUT = Path(__file__).resolve().parents[2] / ".cache/soccer"
OUT.mkdir(exist_ok=True, parents=True)

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["initial", "refined"], default="refined")
    opts = parser.parse_args()
    if opts.mode == "initial":
        rows = []
        for x in (0.30, 0.38, 0.46):
            for y in (0.055, 0.11, 0.165, -0.055, -0.11, -0.165):
                for mode in ("forward", "follow"):
                    result, _ = probe.run({"x": x, "y": y}, mode)
                    rows.append(result)
                    print(x, y, mode, result["passGroundTap"], result["passDribble"], flush=True)
        probe.write_cases(OUT / "strict-initial-reproduced.json", rows)
        sys.exit(0)
    rows = []
    for x, y in [(0.46, 0.11), (0.44, 0.10), (0.48, 0.12), (0.38, 0.11), (0.46, 0.15), (0.40, 0.08)]:
        for mode, speed, end, duration in [
            ("forward", 0.5, 2.6, 5.0),
            ("dribble", 0.40, 5.2, 7.0),
            ("dribble", 0.50, 5.2, 7.0),
        ]:
            result, trace = probe.run({"x": x, "y": y}, mode, speed, end, duration)
            rows.append(result)
            print(
                x,
                y,
                mode,
                speed,
                "lane",
                result["passGroundLane"],
                "close",
                result["passCloseDribble"],
                "episodes",
                len(result["episodes"]),
                "ball",
                np.round(result["ballDisplacement"], 3),
                "root",
                np.round(result["rootDisplacement"], 3),
                "maxdist",
                round(result["postTouchMaxBallDistance"], 3),
                "height",
                round(result["ballPeakHeight"], 3),
                "other",
                result["otherContacts"],
                flush=True,
            )
            if result["passCloseDribble"]:
                (OUT / f"close-{x}-{y}-{speed}.json").write_text(
                    json.dumps({"result": result, "trace": trace})
                )
    probe.write_cases(OUT / "refined-development.json", rows)
    print(
        "PASS REFINED",
        sum(r["passGroundLane"] for r in rows),
        sum(r["passCloseDribble"] for r in rows),
        len(rows),
    )
