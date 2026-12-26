"""Generate conventional MuJoCo elastic-net reference evidence (no learned solver)."""
import argparse
import hashlib
import json
from pathlib import Path
import mujoco
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "public/flex/net.xml"
MATERIALS = {"soft": 10000, "medium": 40000, "firm": 150000}
PINS = np.array([0,1,2,3,4,5,6,7,8,9,17,18,26,27,35,36,44,45,53,54,62,63,71,72,73,74,75,76,77,78,79,80])


def simulate(xml, material, height=.37):
    if material not in MATERIALS or not np.isfinite(height) or not .2 <= height <= .55:
        raise ValueError("Material or drop height outside bounded envelope.")
    modified = xml.replace('young="40000"', f'young="{MATERIALS[material]}"')
    model = mujoco.MjModel.from_xml_string(modified)
    data = mujoco.MjData(model)
    ball = model.geom("ball").id
    q = model.joint("ball_free").qposadr.item()
    data.qpos[q + 2] = .72 + .10 + height
    mujoco.mj_forward(model, data)
    rest = data.flexvert_xpos.copy()
    peak, drift, contact_steps = 0., 0., 0
    minimum = float(data.qpos[q + 2])
    for _ in range(1500):
        mujoco.mj_step(model, data)
        assert np.isfinite(data.qpos).all() and np.isfinite(data.flexvert_xpos).all()
        peak = max(peak, rest[40, 2] - data.flexvert_xpos[40, 2])
        drift = max(drift, np.max(np.linalg.norm(data.flexvert_xpos[PINS] - rest[PINS], axis=1)))
        contact_steps += any(ball in c.geom and 0 in c.flex and c.dist <= 0 for c in data.contact)
        minimum = min(minimum, data.qpos[q + 2])
    assert not data.warning.number.any() and abs(data.time - 3.) < 1e-6
    return dict(material=material, youngPa=MATERIALS[material], dropHeight=height,
                simulatedSeconds=3, peakCenterSag=float(peak), anchorDrift=float(drift),
                contactSteps=int(contact_steps), minimumBallZ=float(minimum),
                ballZ=float(data.qpos[q+2]), modelSha256=hashlib.sha256(modified.encode()).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT/"public/flex/baseline-report.json")
    args = parser.parse_args()
    xml=SOURCE.read_text()
    results = [simulate(xml, material) for material in MATERIALS]
    assert all(r["contactSteps"] > 0 and r["anchorDrift"] < 1e-7 and r["minimumBallZ"] > .25 for r in results)
    assert results[0]["peakCenterSag"] > results[1]["peakCenterSag"] > results[2]["peakCenterSag"]
    report = dict(schemaVersion=1, kind="robot-flex-baseline", solver="MuJoCo finite elements",
                  engine=f"native MuJoCo {mujoco.__version__}", sourceSha256=hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
                  timestep=.002, vertices=81, triangles=128, pinnedVertices=32, trials=results)
    args.out.write_text(json.dumps(report, indent=2, allow_nan=False)+"\n")
    print(json.dumps(report,indent=2))


if __name__ == "__main__":
    main()
