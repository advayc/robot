"""Sealed native holdout for actual benign soccer foot-only ground pass/dribble."""

import hashlib
import json

import mujoco as mj
import numpy as np
from probe_ground_ball import OUT, probe
from soccer.ground_ball import DT, OFFSET_BOUNDS, M, R, holdout_cases, teacher


def pass_gate(r):
    b = r["ballDisplacement"]
    return bool(r["passGroundLane"] and 1.2 <= b[0] <= 2.9 and abs(b[1]) <= 0.35)


def calibration():
    m, d = probe.m, probe.d
    # Characterize only this compliant material proxy, not certified turf.
    probe.case_reset({"x": 3.0, "y": 0.0})
    d.qpos[probe.qball : probe.qball + 3] = [3, 0, 1.5]
    mj.mj_forward(m, d)
    first = None
    peak_after = R
    ratio = 0.0
    vz0 = None
    for i in range(600):
        pre = float(d.qvel[probe.vball + 2])
        mj.mj_step(m, d)
        _, _, _, ground = probe.contacts()
        if ground and first is None:
            first = i
            vz0 = pre
        if first is not None:
            peak_after = max(peak_after, float(d.qpos[probe.qball + 2]))
            ratio = max(ratio, float(d.qvel[probe.vball + 2]) / max(1e-8, abs(vz0)))
        if first is not None and d.qvel[probe.vball + 2] < 0 and peak_after > R + 0.02:
            break
    # Independent rolling test, ball alone from explicitly stated setup.
    probe.case_reset({"x": 3.0, "y": 0.0})
    d.qvel[probe.vball : probe.vball + 6] = [1, 0, 0, 0, 1 / R, 0]
    mj.mj_forward(m, d)
    maxheight = R
    groundticks = 0
    stop = None
    for i in range(1200):
        mj.mj_step(m, d)
        _, _, _, g = probe.contacts()
        groundticks += g
        maxheight = max(maxheight, float(d.qpos[probe.qball + 2]))
        if np.linalg.norm(d.qvel[probe.vball : probe.vball + 2]) < 0.02:
            stop = (i + 1) * DT
            break
    return {
        "dropCenterHeightM": 1.5,
        "firstContactTick": first,
        "reboundPeakCenterM": peak_after,
        "effectivePeakVerticalVelocityRatio": ratio,
        "rollingStartSpeedMps": 1.0,
        "rollingStopTimeS": stop,
        "rollingDistanceM": float(d.qpos[probe.qball] - 3),
        "rollingPeakCenterHeightM": maxheight,
        "rollingGroundContactTicks": groundticks,
    }


def main():
    # Independent seed after both functional candidates are locked. Do not tune on these.
    seed = 892331
    results = []
    for i, case in enumerate(holdout_cases(seed)):
        neutral, _ = probe.run(case, "neutral", 0.5, 2.6, 5)
        ground, gt = probe.run(case, "forward", 0.5, 2.6, 5)
        dribble, dt = probe.run(case, "dribble", 0.4, 5.2, 7)
        ground["passReceivingLane"] = pass_gate(ground)
        results.append({"case": i, "neutral": neutral, "groundPass": ground, "closeDribble": dribble})
        print(
            i,
            "neutral foot",
            neutral["ballFootTicks"],
            "pass",
            ground["passReceivingLane"],
            "dribble",
            dribble["passCloseDribble"],
            "episodes",
            len(dribble["episodes"]),
            "ball",
            np.round(dribble["ballDisplacement"], 3),
            "other",
            dribble["otherContacts"],
            flush=True,
        )
        if i == 0:
            (OUT / "nominal-narrow-traces.json").write_text(
                json.dumps({"groundPass": gt, "closeDribble": dt})
            )
    diff = probe.parked_ball_delta()
    report = {
        "sourcePhysicsSha256": teacher.cfg["modelSha256"],
        "modelSha256": hashlib.sha256(probe.xml.encode()).hexdigest(),
        "actorSha256": teacher.cfg["onnxSha256"],
        "ballRadiusM": R,
        "ballMassKg": M,
        "contextSeed": seed,
        "offsetBounds": OFFSET_BOUNDS,
        "scope": "Official actor voluntary short measured ground passage and ball-relative learned locomotion; no trained soccer policy, no hardware, no hands, no opponent.",
        "calibration": calibration(),
        "parkedBallOriginalActorQposMaxDelta": diff,
        "nominal": results[0],
        "heldOut": results[1:],
        "heldoutGroundPassCount": sum(x["groundPass"]["passReceivingLane"] for x in results[1:]),
        "heldoutDribbleCount": sum(x["closeDribble"]["passCloseDribble"] for x in results[1:]),
    }
    (OUT / "holdout.json").write_text(json.dumps(report, indent=2))
    (OUT / "soccer-ground.xml").write_text(probe.xml)
    print(
        "HOLDOUT",
        report["heldoutGroundPassCount"],
        report["heldoutDribbleCount"],
        len(results) - 1,
        "parked parity",
        diff,
        "calibration",
        report["calibration"],
        flush=True,
    )


if __name__ == "__main__":
    main()
