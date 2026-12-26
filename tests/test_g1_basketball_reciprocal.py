"""Real uninterrupted reciprocal exchange and complete native/WASM case evidence."""
import json
from pathlib import Path
import hashlib
import mujoco as mj
from training.humanoid_sports.g1_basketball_reciprocal import ReciprocalCourt,XML

ROOT=Path(__file__).resolve().parents[1];E=ROOT/"docs/evidence/g1-reciprocal"

def test_continuous_two_way_physical_transfer(monkeypatch):
    original=mj.mj_resetData;resets=[]
    def capture(m,d):
        resets.append(1);return original(m,d)
    monkeypatch.setattr(mj,"mj_resetData",capture)
    court=ReciprocalCourt();r=court.run(0)
    assert len(resets)==1 and r["success"] and r["firstPass"]["success"] and r["preparation"]["passed"]
    b=r["return"]
    assert b["freeFlightS"]>.02 and b["exclusiveReceiverDualHoldS"]>2.8
    assert b["releaseVelocity"][0]<0 and b["airborneBackwardTravelM"]>.015
    assert abs(b["meanFreeFlightAccelerationMps2"]+9.81)<.05
    assert b["floorContactTicks"]==b["forbiddenBallContactTicks"]==0
    assert min(b["finalReceiverPalmForcesN"])>.05 and b["finalFootPads"]==[8,8]
    assert abs(b["endTimeS"]-10.4)<1e-9 and r["ballRespawns"]==0

def test_complete_independent_native_and_wasm_bank():
    native=json.loads((E/"native-49-cases.json").read_text());wasm=json.loads((E/"wasm-49-cases.json").read_text())
    assert native["modelSha256"]==wasm["modelSha256"]==hashlib.sha256(XML.read_bytes()).hexdigest()
    assert native["nominal"]["success"] and wasm["nominal"]["success"]
    for group,label,n,passes in (("holdout","calibrated",20,19),("holdout","stress",20,9),("negative","no-return-release",4,0),("negative","fixed-return-receiver",4,1)):
        a=native[group][label];b=wasm[group][label]
        assert len(a["episodes"])==len(b["episodes"])==n and a["summary"]["completeExchanges"]==b["summary"]["completeExchanges"]==passes
        assert b["successAgreement"]==n and all(r["valid"] and r["ballRespawns"]==0 for r in a["episodes"]+b["episodes"])

def test_actual_extended_hold_not_retimed():
    for engine in ("native","wasm"):
        r=json.loads((E/f"{engine}-extended15_4s.json").read_text())["nominal"]
        assert r["success"] and abs(r["return"]["endTimeS"]-15.4)<1e-9
        assert r["return"]["exclusiveReceiverDualHoldS"]>7.9 and r["return"]["finalBallSpeedMps"]<.001
        assert r["return"]["finalFootPads"]==[8,8]
