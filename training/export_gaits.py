"""Publish fitted action chunks and check their motion with quantized targets."""

import argparse
import json
from pathlib import Path

import numpy as np
from gaits import ROOT, TASKS, Simulation, controls


def export(robot, src):
    sim = Simulation(robot, 3)
    policy = {}
    for name in TASKS:
        params = json.loads((src / f"{robot}-{name}.json").read_text())
        u = controls([params["knots"]], robot, params["ticks"], params["coast"]).round(7)
        delta, tilt, _, _ = sim.measure(u, 12)
        print(robot, name, delta[0].mean(0).round(5), np.degrees(tilt).round(2))
        if tilt.max() > 0.35:
            raise ValueError("Unstable gait")
        policy[name] = dict(mean=delta[0].mean(0).round(6).tolist(), ctrl=u[0].tolist())
    (ROOT / f"public/robots/{robot}.json").write_text(json.dumps(policy, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=ROOT / "checkpoints/gaits")
    ap.add_argument("--robots", nargs="+", default=["biped", "quad", "quad4"])
    opts = ap.parse_args()
    for kind in opts.robots:
        export(kind, opts.src)
