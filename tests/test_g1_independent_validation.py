"""Frozen-policy larger native validation and non-invasive force observation."""
import json
from pathlib import Path

from training.humanoid_sports.g1_basketball import run
from training.humanoid_sports.g1_independent_validation import BASE,CANDIDATE,TRAINING_REPORT,measure,sha,summarize

ROOT=Path(__file__).resolve().parents[1]


def test_force_observer_preserves_exact_physics_and_original_caps():
    contract=json.loads(BASE.read_text())
    observed=measure(contract,{})
    native=run(contract)
    assert {k:v for k,v in observed.items() if k not in (
        "actuatorForce","forceGate","scoreRecoverForce")}==native
    assert observed["forceGate"] and observed["scoreRecoverForce"]
    assert observed["actuatorForce"]["samples"]==2300
    assert observed["actuatorForce"]["allOriginalLimitsActive"]
    assert observed["actuatorForce"]["maximumExcessNm"]==0.
    assert observed["actuatorForce"]["maximumLimitFraction"]<=1.


def test_raw_larger_paired_holdout_reproduces_summary_and_keeps_default():
    r=json.loads((ROOT/"reports/humanoid-sports/g1-cem-independent-holdout.json").read_text())
    assert r["baselineSha256"]==sha(BASE)
    assert r["candidateArtifactSha256"]==sha(CANDIDATE)
    assert r["originalCemReportSha256"]==sha(TRAINING_REPORT)
    assert r["trainingPerformed"] is False and r["defaultControllerChanged"] is False
    assert r["calibrated"]["trialsPerController"]==60
    assert r["expandedStress"]["trialsPerController"]==30
    for name,count in (("calibrated",60),("expandedStress",30)):
        suite=r[name]
        assert len(suite["cases"])==count
        assert summarize(suite["cases"])==suite["summary"]
        for case in suite["cases"]:
            for policy in ("baseline","candidate"):
                row=case[policy]
                assert row["valid"] and row["bothHands"] and row["recovered"] and row["forceGate"]
                assert row["finalFootPads"]==8
                assert row["actuatorForce"]["maximumExcessNm"]==0.
                assert row["resetBallDx"]==case["context"]["dx"]
                assert row["resetBallDz"]==case["context"]["dz"]
                assert row["swingDurationDelta"]==case["context"]["swing_delta"]
    assert r["calibrated"]["summary"]["scoreRecoverForceDelta"]==1
    assert r["expandedStress"]["summary"]["scoreRecoverForceDelta"]==-1
