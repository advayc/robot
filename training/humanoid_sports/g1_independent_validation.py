"""Independent paired validation of the frozen G1 CEM experiment, without training.

Measures the native solver's actual actuator forces after every step while
using the immutable scripted/CEM contracts and the same tested run() scorer.
The default controller is never changed.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import math
from pathlib import Path
import time

import numpy as np
from . import g1_basketball as physics

ROOT=Path(__file__).resolve().parents[2]
BASE=physics.POLICY
CANDIDATE=ROOT/"reports/humanoid-sports/g1-cem-candidate.json"
TRAINING_REPORT=ROOT/"reports/humanoid-sports/g1-cem-report.json"


def measure(contract, context):
    """Observe force-limited native actuators without editing physical state."""
    original=physics.mj.mj_step
    finite=True
    max_excess=0.
    max_fraction=0.
    max_abs_force=0.
    samples=0
    force_limits_active=True

    def measured(model,data,*args,**kwargs):
        nonlocal finite,max_excess,max_fraction,max_abs_force,samples,force_limits_active
        original(model,data,*args,**kwargs)
        values=data.actuator_force
        limits=model.actuator_forcerange
        force_limits_active &= bool(np.all(model.actuator_forcelimited))
        finite &= bool(np.isfinite(values).all())
        if finite:
            max_abs_force=max(max_abs_force,float(np.max(np.abs(values))))
            max_excess=max(max_excess,float(np.max(np.maximum(values-limits[:,1],limits[:,0]-values))))
            max_fraction=max(max_fraction,float(np.max(np.abs(values)/np.maximum(np.abs(limits[:,0]),np.abs(limits[:,1])))))
        samples+=1

    # A fresh worker process owns this module and each run creates its own
    # model/data. The observer never changes qpos, qvel, ctrl, or forces.
    physics.mj.mj_step=measured
    try:
        result=physics.run(contract,**context)
    finally:
        physics.mj.mj_step=original
    contact_force=result["peakHandNormalForceN"]
    force_gate=bool(finite and force_limits_active and samples>0 and max_excess<=1e-6
                    and math.isfinite(contact_force) and (not result["scored"] or contact_force>0))
    return {**result,"actuatorForce":{"samples":samples,"allFinite":finite,
               "allOriginalLimitsActive":force_limits_active,"maximumAbsoluteNm":max_abs_force,
               "maximumLimitFraction":max_fraction,"maximumExcessNm":max_excess},
            "forceGate":force_gate,"scoreRecoverForce":bool(
                  result["scored"] and result["recovered"] and result["valid"] and force_gate)}


def paired_job(job):
    baseline,candidate,ctx=job
    return {"context":ctx,"baseline":measure(baseline,ctx),"candidate":measure(candidate,ctx)}


def context_set(seed,count,dx,dz,dt):
    rng=np.random.default_rng(seed)
    return [{"dx":float(rng.uniform(-dx,dx)),"dz":float(rng.uniform(-dz,dz)),
             "swing_delta":float(rng.uniform(-dt,dt))} for _ in range(count)]


def summarize(rows):
    by={}
    for label in ("baseline","candidate"):
        cases=[r[label] for r in rows]
        by[label]={"valid":sum(r["valid"] for r in cases),
                   "bothHands":sum(r["bothHands"] for r in cases),
                   "scored":sum(r["scored"] for r in cases),
                   "recovered":sum(r["recovered"] for r in cases),
                   "forceGate":sum(r["forceGate"] for r in cases),
                   "scoreRecoverForce":sum(r["scoreRecoverForce"] for r in cases),
                   "peakHandNormalForceN":{"maximum":max(r["peakHandNormalForceN"] for r in cases),
                       "median":float(np.median([r["peakHandNormalForceN"] for r in cases]))},
                   "peakActuatorLimitFraction":max(r["actuatorForce"]["maximumLimitFraction"] for r in cases),
                   "maxActuatorLimitExcessNm":max(r["actuatorForce"]["maximumExcessNm"] for r in cases),
                   "minFinalFootPads":min(r["finalFootPads"] for r in cases)}
    improved=sum(not r["baseline"]["scoreRecoverForce"] and r["candidate"]["scoreRecoverForce"] for r in rows)
    regressed=sum(r["baseline"]["scoreRecoverForce"] and not r["candidate"]["scoreRecoverForce"] for r in rows)
    discordant=improved+regressed
    # Exact paired binomial (McNemar) on discordant outcomes, descriptive only.
    p=1. if discordant==0 else min(1.,2*sum(math.comb(discordant,k) for k in range(min(improved,regressed)+1))/2**discordant)
    return {**by,"pairedImproved":improved,"pairedRegressed":regressed,
            "pairedSame":len(rows)-discordant,"pairedExactTwoSidedP":p,
            "scoreRecoverForceDelta":by["candidate"]["scoreRecoverForce"]-by["baseline"]["scoreRecoverForce"]}


def suite(pool,base,candidate,label,seed,count,dx,dz,dt):
    scenarios=context_set(seed,count,dx,dz,dt)
    rows=[]
    for i,case in enumerate(pool.map(paired_job,((base,candidate,x) for x in scenarios),chunksize=1),1):
        rows.append(case)
        if i%10==0 or i==count:
            print(label,i,"/",count,{"baseline":sum(r["baseline"]["scoreRecoverForce"] for r in rows),
                                      "candidate":sum(r["candidate"]["scoreRecoverForce"] for r in rows)},flush=True)
    return {"label":label,"seed":seed,"trialsPerController":count,
            "ballXRangeM":[-dx,dx],"ballZRangeM":[-dz,dz],"swingDurationDeltaRangeS":[-dt,dt],
            "summary":summarize(rows),"cases":rows}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workers",type=int,default=2)
    p.add_argument("--out",type=Path,default=Path("artifacts/g1-independent-holdout.json"))
    p.add_argument("--calibrated",type=int,default=60)
    p.add_argument("--expanded",type=int,default=30)
    args=p.parse_args()
    if not 1<=args.workers<=4 or not 4<=args.calibrated<=100 or not 0<=args.expanded<=100:
        raise ValueError("Budget outside bounded native validation")
    base=json.loads(BASE.read_text())
    artifact=json.loads(CANDIDATE.read_text())
    learned=artifact["controllerContract"]
    old=json.loads(TRAINING_REPORT.read_text())
    seeds={old["training"]["samplerSeed"],old["training"]["trainSeed"],
           old["training"]["validationSeed"],old["cpuHoldout"]["seed"],2719}
    assert 20270107 not in seeds and 20270108 not in seeds
    assert base["modelSha256"]==learned["modelSha256"]==sha(physics.XML)
    assert artifact["params"]==old["exportedParams"]
    hashes={"modelSha256":sha(physics.XML),"baselineSha256":sha(BASE),
            "candidateArtifactSha256":sha(CANDIDATE),"originalCemReportSha256":sha(TRAINING_REPORT)}
    start=time.monotonic()
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        calibrated=suite(pool,base,learned,"independent-calibrated",20270107,args.calibrated,.003,.002,.015)
        report={"schemaVersion":1,"kind":"g1-cem-independent-paired-validation",
                "backend":{"engine":"native MuJoCo","version":physics.mj.__version__,"device":"cpu"},
                **hashes,"candidateParameters":artifact["params"],
                "defaultControllerChanged":False,"trainingPerformed":False,
                "forceGateDefinition":"Actual per-step original G1 actuator forces finite and inside original limits; finite measured hand contact normal force, positive for a score. Not a real-world safety certification.",
                "calibrated":calibrated}
        if args.expanded:
            report["expandedStress"]=suite(pool,base,learned,"expanded-out-of-calibrated-range",20270108,args.expanded,.008,.006,.040)
    report["elapsedSeconds"]=round(time.monotonic()-start,3)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print(json.dumps({k:report[k]["summary"] for k in ("calibrated","expandedStress") if k in report},indent=2),flush=True)


if __name__=="__main__":
    main()
