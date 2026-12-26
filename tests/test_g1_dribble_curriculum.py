"""Actual solver, genuine scored cycle, fixed feed and separate neutral baseline."""
import hashlib
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from training.humanoid_sports.g1_dribble_curriculum import Court,XML
from training.humanoid_sports.validate_dribble_world import evaluate

ROOT=Path(__file__).resolve().parents[1]


def test_regulation_ball_real_bounce():
    result=evaluate(XML)
    assert result["dropCalibrationPassed"]
    assert np.allclose([r["meanFreeFlightAccelerationMps2"] for r in result["runs"]],-9.81)
    assert all(r["contactObserved"] and r["noPositionWritesAfterReset"] for r in result["runs"])


def test_real_one_cycle_and_neutral_fixed_feed():
    report=json.loads((ROOT/"docs/evidence/regulation-dribble/native-cem.json").read_text())
    assert report["modelSha256"]==hashlib.sha256(XML.read_bytes()).hexdigest()
    court=Court()
    candidate=court.run(report["candidateParameters"],900)
    neutral=court.run(report["candidateParameters"],900,neutral=True)
    assert candidate["initialBallPosition"]==neutral["initialBallPosition"]
    assert candidate["initialBallVelocity"]==neutral["initialBallVelocity"]
    assert candidate["valid"] and neutral["valid"]
    assert candidate["cycles"]==1 and neutral["cycles"]==0
    assert candidate["ballRespawns"]==neutral["ballRespawns"]==0
    assert candidate["peakPalmNormalForceN"]>0 and candidate["peakFloorNormalForceN"]>0
    assert candidate["maxActuatorLimitExcessNm"]<1e-6
    assert candidate["termination"]!="fall"
    event=[e for e in candidate["events"] if e["event"]=="complete-hand-floor-hand"][0]
    assert event["t"]-event["floorTime"]>.02 and event["reboundApexM"]>=.30
    assert any(e["event"]=="floor" and e["t"]==event["floorTime"] for e in candidate["events"])


def test_report_keeps_failures_and_no_sustained_claim():
    report=json.loads((ROOT/"docs/evidence/regulation-dribble/native-cem.json").read_text())
    assert len(report["train"])==37 and sum(len(r["episodes"]) for r in report["train"])==148
    for label,count in (("neutral",0),("calibrated",10),("candidate",17)):
        row=report["holdout"][label]
        assert len(row["episodes"])==20 and row["summary"]["atLeastOne"]==count
        assert row["summary"]["atLeastTwo"]==0 and row["summary"]["fullDuration"]==0
        assert all(r["valid"] and r["ballRespawns"]==0 and r["termination"]!="fall" for r in row["episodes"])


def test_actual_separate_rebound_stage_two_cycles():
    report=json.loads((ROOT/"docs/evidence/regulation-dribble/chain-cem.json").read_text())
    assert report["modelSha256"]==hashlib.sha256(XML.read_bytes()).hexdigest()
    court=Court()
    result=court.run(report["frozenFirstStage"],1087,stage2=report["candidateStage2"],seconds=3.6)
    assert result["cycles"]==2 and result["valid"] and result["termination"]!="fall"
    assert result["ballRespawns"]==0 and result["maxActuatorLimitExcessNm"]<1e-6
    completed=[e for e in result["events"] if e["event"]=="complete-hand-floor-hand"]
    assert len(completed)==2 and all(e["reboundApexM"]>=.3 and e["t"]-e["floorTime"]>.02 for e in completed)
    assert completed[0]["t"]<completed[1]["floorTime"]<completed[1]["t"]
    assert report["holdout"]["separate-rebound-stage"]["summary"]["atLeastTwo"]==2
    assert report["holdout"]["fixed-feedback"]["summary"]["atLeastTwo"]==0
    assert report["holdout"]["separate-rebound-stage"]["summary"]["fullDuration"]==0


def test_separate_stage_oracle_exact_native_wasm_all_pairs():
    evidence = ROOT/"docs/evidence/regulation-dribble"
    native_raw = (evidence/"chain-oracle-native.json").read_bytes()
    wasm_raw = (evidence/"chain-oracle-wasm.json").read_bytes()
    assert hashlib.sha256(native_raw).hexdigest() == "cbee288fdea754a10099344163309c17da34fe776e7fee7dc66d8e6c649c53c3"
    assert hashlib.sha256(wasm_raw).hexdigest() == "4a05b6b9f4f1c555cb14de1bc13b79728b57831d871a1998a592c101ee091050"
    n, w = json.loads(native_raw), json.loads(wasm_raw)
    assert n["modelSha256"] == w["modelSha256"] == hashlib.sha256(XML.read_bytes()).hexdigest()
    for bank, start, cycles, two in (("calibrated",1120,12,1),("widerStress",1160,14,3)):
        for mode, expected, twice in (("fixed",11,0),("twoStage",cycles,two)):
            a,b=n["banks"][bank][mode],w["banks"][bank][mode]
            assert a["summary"]==b["summary"]
            assert a["summary"]["completedCycles"]==expected and a["summary"]["atLeastTwo"]==twice
            assert a["summary"]["fullDuration"]==0 and a["summary"]["falls"]==0
            assert b["cycleCountAgreement"]==12
            assert [r["seed"] for r in a["episodes"]]==[r["seed"] for r in b["episodes"]]==list(range(start,start+12))
            for x,y in zip(a["episodes"],b["episodes"]):
                assert x["cycles"]==y["cycles"] and x["valid"] and y["valid"]
                assert x["ballRespawns"]==y["ballRespawns"]==0
