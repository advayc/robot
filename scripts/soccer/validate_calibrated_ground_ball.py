"""Fresh sealed soccer holdout for the independently calibrated turf proxy.
True-foot short ground pass and measured-ball close dribble. No replay, no ball
position writes after initial setup, no hands or other robot body contact.
"""

import hashlib
import json

import numpy as np
from probe_calibrated_ground_ball import OUT, probe
from soccer.ground_ball import OFFSET_BOUNDS, M, R, holdout_cases, teacher


def validate_holdout(*, seed, mode, speed, prefix, feedback):
    results = []
    for i, case in enumerate(holdout_cases(seed)):
        neutral, _ = probe.run(case, "neutral", 0.5, 2.6, 5)
        ground, gt = probe.run(case, "short-pass", 0.5, 2.6, 5)
        dribble, dt = probe.run(case, mode, speed, 5.2, 7)
        results.append({"case": i, "neutral": neutral, "groundPass": ground, "closeDribble": dribble})
        print(
            i,
            "neutral foot",
            neutral["ballFootTicks"],
            "pass",
            ground["passShortGround"],
            "dribble",
            dribble["passCloseDribble"],
            "episodes",
            len(dribble["episodes"]),
            "ball",
            np.round(dribble["ballDisplacement"], 3),
            "other",
            dribble["otherContacts"],
            "ground",
            dribble["ballGroundTicks"],
            flush=True,
        )
        if i == 0:
            (OUT / f"{prefix}nominal-traces.json").write_text(
                json.dumps({"groundPass": gt, "closeDribble": dt})
            )
    diff = probe.parked_ball_delta()
    calibration = json.loads((OUT / "calibration.json").read_text())
    assert calibration["modelSha256"] == hashlib.sha256(probe.xml.encode()).hexdigest()
    report = {
        "sourcePhysicsSha256": teacher.cfg["modelSha256"],
        "modelSha256": hashlib.sha256(probe.xml.encode()).hexdigest(),
        "actorSha256": teacher.cfg["onnxSha256"],
        "scope": f"Calibrated regulation-size/mass thin-shell soccer-surface proxy. Short pass stops gait after actual foot-contact episode, close dribble uses {feedback}; no trained soccer policy or hardware.",
        "ballRadiusM": R,
        "ballMassKg": M,
        "seed": seed,
        "offsetBounds": OFFSET_BOUNDS,
        "predeclaredGrounding": "At least 20% actual floor contacts AND >=93% near-surface for pass / >=97% close dribble, max 6cm/3.5cm rise. Independent 1m ideal ramp-equivalent roll of this contact proxy only has 22% solver floor-contact ticks, peak ~7mm above ground; require actual floor contacts, not continuous contact flags.",
        "calibration": calibration,
        "parkedBallOriginalActorQposMaxDelta": diff,
        "nominal": results[0],
        "heldOut": results[1:],
        "heldoutGroundPassCount": sum(x["groundPass"]["passShortGround"] for x in results[1:]),
        "heldoutDribbleCount": sum(x["closeDribble"]["passCloseDribble"] for x in results[1:]),
    }
    (OUT / f"{prefix}holdout.json").write_text(json.dumps(report, indent=2))
    (OUT / "soccer-calibrated-ground.xml").write_text(probe.xml)
    print(
        "HOLDOUT",
        report["heldoutGroundPassCount"],
        report["heldoutDribbleCount"],
        len(results) - 1,
        "parked parity",
        diff,
        flush=True,
    )


def main():
    validate_holdout(
        seed=16821,
        mode="dribble",
        speed=0.4,
        prefix="",
        feedback="bounded measured simulated ball position",
    )


if __name__ == "__main__":
    main()
