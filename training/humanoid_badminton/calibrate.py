"""Create an exact replay contract and honest near-context stress report.

The three return presets were selected from a native physics parameter scan,
not from a trained policy. Record all stress trials, including misses. The
browser can replay the same reset state and bounded control law.
"""
from __future__ import annotations
from dataclasses import asdict
import json
from pathlib import Path
import numpy as np
import mujoco as mj
from .env import (HumanoidBadminton, digest, z_to, DT, DRAG, ANG_DRAG, PRESSURE,
                  NET_TOP, CLEARANCE_RADIUS, STEPS)

ROOT=Path(__file__).resolve().parents[2]
MANIFEST=ROOT/"public/arena/g1-badminton.json"
REPORT=ROOT/"reports/sports/g1-badminton-report.json"
ARM=[-2,0,.75,1.9,-1.5,1.5,0]
FAST_ARM=[-1.85,0,.75,1.9,-1.5,1.6,-.15]
CONTEXTS=[
    # label, speed, starting height, lateral position, swing delay
    ("Training serve A",8.7,3.45,-.30,.47),
    ("Training serve B",8.9,3.42,-.30,.45),
    ("Training serve C",9.1,3.37,-.30,.45),
    ("Difficult serve",9.,2.9,-.65,.42),
]
LEG_DELTA=.05
DURATION=.3
RECOVERY_START=1.
RECOVERY_DURATION=.75

def context(label,speed,height,y,delay):
    v=np.array([-speed,0.,-.1])
    q=z_to(-v)
    mat=np.empty(9);mj.mju_quat2Mat(mat,q)
    # Initial input height refers to the cork center; the physical free joint
    # is at COM (8 mm toward feathers), so transform only the reset coordinate.
    com=np.array([1.8,y,height])+mat.reshape(3,3)@np.array([0,0,.008])
    return {"name":label,"speedMps":speed,"heightMeters":height,"lateralMeters":y,"delaySeconds":delay,
            "position":com.tolist(),"velocity":v.tolist()}


def control(speed):
    # Calibrated piecewise controller based only on observed reset context.
    return ARM if speed<=9 else FAST_ARM

def target_ctrl(snap,arm):
    swing=snap["ctrl"].copy();swing[22:29]=arm
    for off in (0,6):
        swing[off]+=LEG_DELTA/2;swing[off+3]-=LEG_DELTA;swing[off+4]+=LEG_DELTA/2
    return swing

def make():
    env=HumanoidBadminton()
    snap=env.make_ready()
    assert snap["tilt"]<.15
    swing=snap["ctrl"].copy()
    swing[22:29]=ARM
    for off in (0,6):
        swing[off]+=LEG_DELTA/2;swing[off+3]-=LEG_DELTA;swing[off+4]+=LEG_DELTA/2
    env.check_ctrl(swing)
    cases=[context(*c) for c in CONTEXTS]
    nominal=[]
    gravity_samples=[]
    for c in cases:
        arm=control(c["speedMps"]);c["swingCtrl"]=target_ctrl(snap,arm).tolist()
        result,trace=env.run(snap,c["position"],c["velocity"],arm,start=c["delaySeconds"],
                             duration=DURATION,recover_start=RECOVERY_START,recover_duration=RECOVERY_DURATION,
                             leg_delta=LEG_DELTA,trace=True)
        nominal.append({"case":c,"result":asdict(result)})
        if c["name"]==CONTEXTS[0][0]:
            gravity_samples=[s for s in trace if not s["shuttleContacts"]]
    assert all(v["result"]["score"] and v["result"]["recovered"] for v in nominal[:3])
    assert not nominal[3]["result"]["score"]
    gravity_error=max(float(np.linalg.norm(np.asarray(s["acceleration"])-s["expectedFreeAcceleration"])) for s in gravity_samples)
    assert len(gravity_samples)>30 and gravity_error<1e-5
    rng=np.random.default_rng(2027)
    stress=[]
    # Independent continuous near-context perturbations. These were not used
    # to select the calibrated presets; report the actual hit/score rates.
    for i in range(24):
        if i<12:
            speed=float(rng.uniform(8.7,9.3));height=3.4-.18*(speed-9)+float(rng.uniform(-.018,.018));y=float(rng.uniform(-.312,-.288))
        else:
            speed=float(rng.uniform(7.5,10));height=float(rng.uniform(3.0,3.85));y=float(rng.uniform(-.65,-.05))
        delay=float(np.clip(.45-.06*(speed-9),.36,.60))
        c=context(("Near serve " if i<12 else "Broad serve ")+str(i+1),speed,height,y,delay)
        arm=control(speed);c["swingCtrl"]=target_ctrl(snap,arm).tolist()
        result=env.run(snap,c["position"],c["velocity"],arm,start=c["delaySeconds"],
                       duration=DURATION,recover_start=RECOVERY_START,recover_duration=RECOVERY_DURATION,
                       leg_delta=LEG_DELTA)
        stress.append({"case":c,"result":asdict(result)})
    policy={"schemaVersion":1,"kind":"g1-badminton-scripted-return","modelSha256":digest(),"timestep":DT,
            "timeoutSeconds":STEPS*DT,
            "initial":{"robotQpos":snap["qpos"].tolist(),"robotQvel":snap["qvel"].tolist(),"ctrl":snap["ctrl"].tolist()},
            "controller":{"swingCtrl":swing.tolist(),"recoveryCtrl":snap["ctrl"].tolist(),"swingSeconds":DURATION,
                          "recoveryStartSeconds":RECOVERY_START,"recoverySeconds":RECOVERY_DURATION,
                          "interpolation":"cubic-smoothstep","legKneeCommandDeltaRadians":LEG_DELTA},
            "serveCases":cases,
            "aerodynamics":{"gravity":[0.,0.,-9.81],"dragCoefficient":DRAG,"angularDragCoefficient":ANG_DRAG,
                            "pressureOffset":PRESSURE.tolist(),"shuttleMassKg":.005},
            "validation":{"nearTrials":12,"broadTrials":12,"nearLegalAndRecovered":sum(x["result"]["score"] and x["result"]["recovered"] for x in stress[:12]),"broadLegalAndRecovered":sum(x["result"]["score"] and x["result"]["recovered"] for x in stress[12:])},
            "scoreGate":{"netTop":NET_TOP,"conservativeShuttleClearanceRadius":CLEARANCE_RADIUS,
                         "landingMinX":.02,"landingMaxX":6.7-CLEARANCE_RADIUS,"landingMaxAbsY":2.59-CLEARANCE_RADIUS,
                         "activeRacketMinSpeedMps":.3},
            "recovery":{"minHeight":.72,"maxTiltRad":.16,"maxRootSpeed":.15,"minFootPads":6},
            "scope":"Physical calibrated G1 wrist-racket return with coordinated standing leg and arm motion; no learned gait, finger grasp or rally."}
    for c in policy["serveCases"]:
        c["shuttleQpos"]=c["position"]+z_to(-np.asarray(c["velocity"])).tolist()
        c["shuttleQvel"]=c["velocity"]+[0.,0.,0.]
    report={"schemaVersion":1,"modelSha256":digest(),"backend":"MuJoCo native CPU",
            "calibratedCases":nominal,
            "stress":{"seed":2027,"trials":len(stress),"active":sum(s["result"]["active"] for s in stress),
                      "legal":sum(s["result"]["score"] for s in stress),"recovered":sum(s["result"]["recovered"] for s in stress),
                      "legalAndRecovered":sum(s["result"]["score"] and s["result"]["recovered"] for s in stress),"nearLegalAndRecovered":sum(x["result"]["score"] and x["result"]["recovered"] for x in stress[:12]),"broadLegalAndRecovered":sum(x["result"]["score"] and x["result"]["recovered"] for x in stress[12:]),"cases":stress},
            "dragValidation":{"uncontactedSampleCount":len(gravity_samples),
                              "maximumVectorAccelerationError":gravity_error,
                              "samples":gravity_samples},
            "timing":{"physicsStepSeconds":DT,"outputFrameRate":60,"nativeTicks":STEPS,
                      "frameCount":round(STEPS*DT*60),"maximumTimeErrorSeconds":max(abs(round(i/60/DT)*DT-i/60) for i in range(1,round(STEPS*DT*60)+1))},
            "limitations":"Selected scripted return presets, native stress tests, not general learned performance or regulatory equipment certification."}
    MANIFEST.write_text(json.dumps(policy,indent=2)+"\n")
    REPORT.parent.mkdir(parents=True,exist_ok=True)
    REPORT.write_text(json.dumps(report,indent=2)+"\n")
    print({k:v for k,v in report["stress"].items() if k!="cases"})
    print("drag validation",len(gravity_samples),gravity_error)
    print("contract",digest())
    for r in nominal:print(r["case"]["name"],r["result"]["score"],r["result"]["recovered"],r["result"]["first_contact_pair"],r["result"]["landing_x"])


if __name__=="__main__":
    make()
