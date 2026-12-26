"""Real articulated G1 palm touch, basket crossing and free-base recovery."""
import hashlib
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from training.humanoid_sports.g1_basketball import run, XML

ROOT=Path(__file__).resolve().parents[1]


def test_original_g1_servos_and_unconstrained_ball():
    robot=mj.MjModel.from_xml_path(str(ROOT/"public/embodiments/g1.xml"))
    scene=mj.MjModel.from_xml_path(str(XML))
    assert scene.nq==robot.nq+7==43
    assert scene.nv==robot.nv+6==41
    assert scene.nu==robot.nu==29 and scene.neq==robot.neq==0
    assert np.array_equal(scene.actuator_forcerange,robot.actuator_forcerange)
    assert np.array_equal(scene.actuator_ctrlrange,robot.actuator_ctrlrange)
    assert np.array_equal(scene.actuator_trnid,robot.actuator_trnid)
    assert scene.geom("left_rubber_hand_contact").id>=0
    assert scene.geom("right_rubber_hand_contact").id>=0
    assert scene.joint("sports_ball_free").type.item()==mj.mjtJoint.mjJNT_FREE


def test_fresh_reset_scores_and_recovers():
    policy=json.loads(XML.with_suffix(".json").read_text())
    assert policy["modelSha256"]==hashlib.sha256(XML.read_bytes()).hexdigest()
    result=run(policy)
    assert result["valid"] and result["bothHands"] and result["scored"] and result["recovered"]
    assert result["crossing"]["secondsSinceContact"]>.02
    assert result["peakHandNormalForceN"]>0.
    assert result["finalFootPads"]==8
    assert result["holdBothFraction"]>.90
    assert result==run(policy)


def test_no_arm_swing_does_not_score():
    policy=json.loads(XML.with_suffix(".json").read_text())
    policy["controller"]["swingCtrl"]=policy["initial"]["ctrl"]
    r=run(policy)
    assert r["valid"] and not r["scored"]
