"""Regenerate the browser's motion import specifications from the physics models."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "training"))
from movement import configuration  # noqa: E402


def specs():
    result = {}
    for robot, n in [("biped", 7), ("quad", 4), ("quad", 6), ("spot", 12), ("arms", 18)]:
        joints, neutral, limits = configuration(robot, n)
        result[robot + str(n)] = {
            "joints": joints,
            "neutral": neutral.tolist(),
            "limits": limits.tolist(),
        }
    return result


if __name__ == "__main__":
    (ROOT / "src/model/joints.json").write_text(json.dumps(specs(), indent=2) + "\n")
