"""Run the calibrated ground-ball trials on development cases."""

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from soccer.ground_ball import GroundBall

probe = GroundBall(calibrated=True)
OUT = Path(__file__).resolve().parents[2] / ".cache/soccer/calibrated"
OUT.mkdir(exist_ok=True, parents=True)

if __name__ == "__main__":
    rows = []
    # Different development cases, not the original sealed seed16821 outcomes.
    contexts = [(0.455, 0.10), (0.465, 0.12), (0.475, 0.10), (0.45, 0.12), (0.46, 0.11), (0.48, 0.115)]
    for x, y in contexts:
        for mode, speed, end, duration in [
            ("short-pass-feedback", 0.5, 2.6, 5.0),
            ("local-dribble", 0.30, 5.2, 7.0),
            ("local-dribble", 0.32, 5.2, 7.0),
            ("local-dribble", 0.34, 5.2, 7.0),
        ]:
            result, trace = probe.run({"x": x, "y": y}, mode, speed, end, duration)
            rows.append(result)
            print(
                x,
                y,
                mode,
                speed,
                "pass",
                result["passShortGround"],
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
                "height",
                round(result["ballPeakHeight"], 3),
                "other",
                result["otherContacts"],
                flush=True,
            )
    probe.write_cases(OUT / "feedback-development.json", rows)
    print(
        "PASS FEEDBACK DEV",
        sum(r["passShortGround"] for r in rows),
        sum(r["passCloseDribble"] for r in rows),
        len(rows),
    )
