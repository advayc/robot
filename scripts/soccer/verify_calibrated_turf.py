"""Full exact G1 world soccer ball material verification, no active robot-ball interactions."""

import hashlib
import json
import math

import mujoco as mj
from calibrate_turf import drop
from probe_calibrated_ground_ball import OUT, probe
from soccer.ground_ball import DT, M, R

SRC = {
    "requirements": "https://digitalhub.fifa.com/asset/f13cc722-c116-47c8-b5a9-2e65e469a301/FIFA-quality-programme-for-football-turf-Test-Manual-II-Test-requirements.pdf",
    "methods": "https://digitalhub.fifa.com/m/7cfc3106515eb3e2/original/FIFA-Quality-Programme-for-Football-Turf-Test-Manual-I-Test-Methods-August-2025-edition.pdf",
    "requirementsSha256": "05b832dd26da864b4af492313e8625b817b4b4da3bead371fb418ebcfb5fac72",
    "methodsSha256": "9976bcbba6069761343c83de6d2b9e82fe90b54d911d6c415c89c208357a7c65",
    "law2": "https://www.theifab.com/laws/latest/the-ball/",
}


def full_drop(h, x=3.0, y=2.0):
    m, d = probe.m, probe.d
    probe.case_reset({"x": x, "y": y})
    d.qpos[probe.qball + 2] = R + h
    mj.mj_forward(m, d)
    first = None
    left = None
    second = None
    apex = R
    minz = 3.0
    was = False
    for i in range(1200):
        mj.mj_step(m, d)
        _, touch, other, c = probe.contacts()
        assert not touch and not other
        if c and first is None:
            first = i
        if first is not None:
            minz = min(minz, float(d.qpos[probe.qball + 2]))
            if not c and was and left is None:
                left = i
            if left is not None:
                apex = max(apex, float(d.qpos[probe.qball + 2]))
                if c and not was:
                    second = i
                    break
        was = c
    assert first is not None and second is not None
    acoustic = 1.23 * ((second - first) * DT - 0.025) ** 2
    return dict(
        undersideReleaseM=h,
        position=[x, y],
        undersideApexM=apex - R,
        acousticHeightM=acoustic,
        firstImpactTick=first,
        secondImpactTick=second,
        peakCompressionM=max(0, R - minz),
    )


def full_roll(v0):
    m, d = probe.m, probe.d
    probe.case_reset({"x": 3.0, "y": 2.0})
    d.qvel[probe.vball : probe.vball + 6] = [v0, 0, 0, 0, v0 / R, 0]
    mj.mj_forward(m, d)
    stop = None
    maxz = R
    ground = 0
    for i in range(6000):
        mj.mj_step(m, d)
        _, touch, other, g = probe.contacts()
        assert not touch and not other
        ground += int(g)
        maxz = max(maxz, float(d.qpos[probe.qball + 2]))
        if abs(d.qvel[probe.vball]) < 0.015:
            stop = (i + 1) * DT
            break
    return dict(
        rampEquivalentEntrySpeedMps=v0,
        stopTimeS=stop,
        rollDistanceM=float(d.qpos[probe.qball] - 3),
        peakCenterHeightM=maxz,
        actualFloorContactTicks=ground,
    )


# FIFA 2024-01: release 2m underside, concrete reference 1.45m±.03.
# FIFA 2024-02: roll from 1m ramp height on 100mm-spaced rails. We model
# its ideal no-slip thin-shell energy-equivalent horizontal entry speed, not actual test apparatus.
v0 = math.sqrt(2 * 9.81 / (1 + (2 / 3) * R * R / (R * R - 0.05**2)))
concrete = drop((-35000, -25))
turf = [full_drop(h, 3 + i * 0.3, 2.0) for i, h in enumerate([1.99, 2.0, 2.01])]
turf.extend(full_drop(2.0, x, y) for x, y in [(3.0, -2.0), (3.3, -2.3), (3.6, -2.6), (4.0, 2.6)])
rolling = full_roll(v0)
report = {
    "officialSource": SRC,
    "scope": "Simulation proxy only; approximates specified normal-gravity vertical underside drop, measures apex and acoustic-equivalent; rolling speed derived from ideal thin-shell ramp energy, not actual FIFA ramp/field/equipment certification.",
    "diameterM": 2 * R,
    "massKg": M,
    "thinShellInertiaKgM2": 2 / 3 * M * R * R,
    "concreteReference": concrete,
    "turfPairSolref": [0.025, 0.16],
    "turfPairRollingFriction": 0.02,
    "qualityProReboundRangeM": [0.60, 0.85],
    "qualityProInitialRollRangeM": [4, 8],
    "fullModelDrops": turf,
    "fullModelRampEquivalentRoll": rolling,
    "modelSha256": hashlib.sha256(probe.xml.encode()).hexdigest(),
}
(OUT / "calibration.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
