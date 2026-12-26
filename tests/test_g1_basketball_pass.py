"""Real two-body physical acquisition, release, flight, catch and recovery."""
import hashlib
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from training.humanoid_sports.g1_basketball_pass import PassCourt,XML,POLICY

ROOT=Path(__file__).resolve().parents[1]
EVIDENCE=ROOT/"docs/evidence/g1-pass"


def test_two_original_unconstrained_g1s_and_real_ball():
    robot=mj.MjModel.from_xml_path(str(ROOT/"public/embodiments/g1.xml"));m=mj.MjModel.from_xml_path(str(XML))
    assert (m.nq,m.nv,m.nu,m.neq)==(79,76,58,0)
    assert np.array_equal(m.actuator_forcerange[:29],robot.actuator_forcerange)
    assert np.array_equal(m.actuator_forcerange[29:],robot.actuator_forcerange)
    assert np.array_equal(m.actuator_ctrlrange[:29],robot.actuator_ctrlrange)
    assert np.array_equal(m.actuator_ctrlrange[29:],robot.actuator_ctrlrange)
    assert m.joint("sports_ball_free").type.item()==mj.mjtJoint.mjJNT_FREE


def test_actual_nominal_airborne_transfer_and_no_release_negative():
    court=PassCourt();r=court.run(0)
    assert r["success"] and r["valid"] and r["ballRespawns"]==0
    assert r["senderDualHoldFraction"]==1 and r["receiverHands"]==2
    assert r["freeFlightS"]>.02 and r["airborneForwardTravelM"]>.015
    assert abs(r["meanFreeFlightAccelerationMps2"]+9.81)<.05
    assert r["exclusiveReceiverDualHoldS"]>2.8
    assert min(r["finalReceiverPalmNormalForcesN"])>.05
    assert r["floorContactTicks"]==r["forbiddenBallContactTicks"]==0
    assert r["finalFootPads"]==[8,8] and r["finalBallSpeedMps"]<.02
    assert r["maxActuatorLimitExcessNm"]<1e-6
    n=court.run(0,negative="no-release")
    assert n["valid"] and not n["success"] and n["ballRespawns"]==0


def test_all_physical_native_wasm_cases_retained_and_agree():
    native=json.loads((EVIDENCE/"native-53-cases.json").read_text());wasm=json.loads((EVIDENCE/"wasm-53-cases.json").read_text())
    digest=hashlib.sha256(XML.read_bytes()).hexdigest()
    assert native["modelSha256"]==wasm["modelSha256"]==digest
    assert native["calibratedNominal"]["success"] and wasm["calibratedNominal"]["success"]
    for cat,label,count,successes in (("holdout","calibrated",20,17),("holdout","stress",20,13),
        ("negative","no-release",4,0),("negative","fixed-ready-receiver",4,2),("negative","fixed-prepared-receiver",4,0)):
        a=native[cat][label];b=wasm[cat][label]
        assert len(a["episodes"])==len(b["episodes"])==count
        assert a["summary"]["successes"]==b["summary"]["successes"]==successes
        assert b["successAgreement"]==count
        assert all(r["valid"] and r["ballRespawns"]==0 for r in a["episodes"]+b["episodes"])
