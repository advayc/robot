"""Bounded simulation-only CEM optimization of a real G1 throw controller.

The shipped scripted layup remains default. This experiment optimizes three
physical servo-trajectory parameters using actual MuJoCo score/recovery reward,
then assesses a separate, unused random reset/timing holdout.
"""
from __future__ import annotations
import argparse
from copy import deepcopy
import json
from pathlib import Path
import time
import numpy as np

from .g1_basketball import POLICY, run

LOW=np.array([-1.92,1.68,.38])
HIGH=np.array([-1.68,1.92,.52])
BASE=np.array([-1.8,1.8,.45])


def contexts(seed,count):
    rng=np.random.default_rng(seed)
    return [{"dx":float(rng.uniform(-.003,.003)),
             "dz":float(rng.uniform(-.002,.002)),
             "swing_delta":float(rng.uniform(-.015,.015))} for _ in range(count)]


def candidate(base,params):
    params=np.asarray(params,float)
    if params.shape!=(3,) or not np.isfinite(params).all() or np.any(params<LOW) or np.any(params>HIGH):
        raise ValueError("Throw parameters exceed bounded physical experiment interval")
    if base["kind"]!="g1-basketball-scripted-layup":
        raise ValueError("Expected the exact scripted baseline")
    out=deepcopy(base)
    out["controller"]["swingSeconds"]=float(params[2])
    for off in (15,22):
        out["controller"]["swingCtrl"][off]=float(params[0])
        out["controller"]["swingCtrl"][off+3]=float(params[1])
    return out


def reward(case):
    if not case["valid"]:
        return -6.
    tilt=min(case["maximumRootTiltRad"],1.)
    crossing=case["crossing"]
    error=min(crossing["offsetM"],1.) if crossing else 1.
    if case["scored"] and case["recovered"]:
        return 5.-error-.25*tilt
    if not case["recovered"]:
        return -2.-tilt # no reward for a scored shot followed by unsafe balance loss
    if case["bothHands"]:
        return .5-error-.25*tilt
    return -1.-error


def quality(rows):
    return (sum(r["scored"] and r["recovered"] for r in rows),
            sum(r["recovered"] for r in rows),float(np.mean([reward(r) for r in rows])))


def metrics(rows):
    return {"trials":len(rows),"valid":sum(r["valid"] for r in rows),
            "scored":sum(r["scored"] for r in rows),"recovered":sum(r["recovered"] for r in rows),
            "scoreAndRecover":sum(r["scored"] and r["recovered"] for r in rows),
            "meanReward":float(np.mean([reward(r) for r in rows])),
            "cases":[{**r,"reward":reward(r)} for r in rows]}


class Native:
    @property
    def metadata(self):
        import mujoco
        return {"backend":"cpu-mujoco","mujoco":mujoco.__version__,"device":"cpu"}

    def batch(self,jobs):
        return [run(c,**ctx) for c,ctx in jobs]


def evaluate_population(env,base,population,scenario):
    jobs=[(candidate(base,p),ctx) for p in population for ctx in scenario]
    result=env.batch(jobs)
    size=len(scenario)
    return [result[i*size:(i+1)*size] for i in range(len(population))]


def compare(cpu,cuda):
    if len(cpu)!=len(cuda):
        raise ValueError("Mismatched CPU/CUDA trial lengths")
    for a,b in zip(cpu,cuda):
        if any(a[k]!=b[k] for k in ("resetBallDx","resetBallDz","swingDurationDelta")):
            raise ValueError("Paired backend trial reset or timing differs")
    crossing_deltas=[abs(a["crossing"]["offsetM"]-b["crossing"]["offsetM"])
                     for a,b in zip(cpu,cuda) if a["crossing"] and b["crossing"]]
    result={k+"Agreement":sum(a[k]==b[k] for a,b in zip(cpu,cuda))
            for k in ("scored","recovered","valid","bothHands")}
    result.update(trials=len(cpu),pairedCrossings=len(crossing_deltas),
                  maxCrossingOffsetDeltaM=max(crossing_deltas,default=None),
                  maxFinalRootHeightDeltaM=max(abs(a["finalRootHeightM"]-b["finalRootHeightM"])
                      for a,b in zip(cpu,cuda)),
                  scoreDisagreementIndices=[i for i,(a,b) in enumerate(zip(cpu,cuda))
                                           if a["scored"]!=b["scored"]])
    return result


def backend(args):
    if args.backend=="warp":
        from .g1_basketball_warp import WarpHumanoid
        return WarpHumanoid()
    return Native()


def probe(args):
    if not 8<=args.holdout<=100:
        raise ValueError("Probe budget must be 8–100")
    env=backend(args) # explicit CUDA failure before any CPU reference work, no fallback
    contract=json.loads(POLICY.read_text())
    cases=[{"dx":0.,"dz":0.,"swing_delta":0.},*contexts(args.holdout_seed,args.holdout-1)]
    jobs=[(contract,x) for x in cases]
    cpu=Native().batch(jobs)
    report={"schemaVersion":1,"kind":"g1-physical-backend-probe",
            "modelSha256":contract["modelSha256"],"backend":env.metadata,
            "seed":args.holdout_seed,"cpu":metrics(cpu)}
    if args.backend=="warp":
        cuda=env.batch(jobs)
        report.update(cuda=metrics(cuda),agreement=compare(cpu,cuda))
    args.out.mkdir(parents=True,exist_ok=True)
    (args.out/"g1-backend-probe.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print({"cpuScoreAndRecover":report["cpu"]["scoreAndRecover"],"trials":len(cases),
           "cudaScoreAndRecover":report.get("cuda",{}).get("scoreAndRecover"),
           "agreement":report.get("agreement")},flush=True)


def optimize(args):
    if not 1<=args.iterations<=20 or not 6<=args.population<=64 or not 3<=args.contexts<=32:
        raise ValueError("Training budget outside bounded experiment")
    if not 8<=args.holdout<=100:
        raise ValueError("Holdout budget outside 8–100")
    seeds=(args.seed,args.train_seed,args.validation_seed,args.holdout_seed)
    if len(set(seeds))!=4:
        raise ValueError("Sampler, training, validation and holdout seeds must differ")
    base=json.loads(POLICY.read_text())
    rng=np.random.default_rng(args.seed)
    train=contexts(args.train_seed,args.contexts)
    validation=contexts(args.validation_seed,args.contexts)
    final=contexts(args.holdout_seed,args.holdout)
    env=backend(args)
    start=time.monotonic()
    mean,best=BASE.copy(),BASE.copy()
    std=np.array([.045,.045,.018])
    base_val=evaluate_population(env,base,[best],validation)[0]
    best_quality=quality(base_val)
    history=[]
    total=len(validation)
    for iteration in range(args.iterations):
        population=np.clip(rng.normal(mean,std,size=(args.population,3)),LOW,HIGH)
        population[:2]=(mean,best)
        train_rows=evaluate_population(env,base,population,train)
        elite_idx=sorted(range(len(population)),key=lambda i:quality(train_rows[i]),reverse=True)[:max(2,len(population)//4)]
        elite=population[elite_idx]
        mean=.25*mean+.75*elite.mean(0)
        std=np.maximum([.005,.005,.002],.25*std+.75*elite.std(0))
        val_candidates=[mean,*elite[:2]]
        val_rows=evaluate_population(env,base,val_candidates,validation)
        idx=max(range(len(val_candidates)),key=lambda i:quality(val_rows[i]))
        if quality(val_rows[idx])>best_quality:
            best=val_candidates[idx].copy()
            best_quality=quality(val_rows[idx])
        history.append({"iteration":iteration+1,"bestValidationQuality":list(best_quality),
                        "trainingCandidates":[{"params":p.tolist(),"metrics":metrics(r)}
                                              for p,r in zip(population,train_rows)],
                        "validationCandidates":[{"params":p.tolist(),"metrics":metrics(r)}
                                                for p,r in zip(val_candidates,val_rows)]})
        total+=len(population)*len(train)+len(val_candidates)*len(validation)
        print({"iteration":iteration+1,"bestValidationQuality":best_quality,
               "bestParameters":best.tolist(),"rollouts":total},flush=True)
    policy=candidate(base,best)
    # Public default is never overwritten. Export under the caller's artifact directory.
    args.out.mkdir(parents=True,exist_ok=True)
    path=args.out/"g1-cem-candidate.json"
    path.write_text(json.dumps({"schemaVersion":1,"kind":"g1-cem-experimental-controller",
                                "modelSha256":base["modelSha256"],"params":best.tolist(),
                                "trainingBackend":env.metadata,"controllerContract":policy},indent=2)+"\n")
    # Evaluate the exact serialized candidate, not the transient optimizer state.
    exported=json.loads(path.read_text())["controllerContract"]
    reference=Native()
    holdout_base=reference.batch([(base,x) for x in final])
    holdout_learned=reference.batch([(exported,x) for x in final])
    report={"schemaVersion":1,"kind":"g1-cem-setpoint-experiment","modelSha256":base["modelSha256"],
            "backend":env.metadata,"training":{"samplerSeed":args.seed,"trainSeed":args.train_seed,
                "validationSeed":args.validation_seed,"trainContexts":train,"validationContexts":validation,
                "population":args.population,"iterations":args.iterations,"totalRollouts":total,
                "initialParams":BASE.tolist(),"baselineValidation":metrics(base_val),"history":history},
            "exportedParams":best.tolist(),
            "cpuHoldout":{"seed":args.holdout_seed,"baseline":metrics(holdout_base),
                          "candidate":metrics(holdout_learned)},
            "defaultControllerChanged":False}
    if args.backend=="warp":
        report["cudaHoldout"]={"seed":args.holdout_seed,
            "baseline":metrics(env.batch([(base,x) for x in final])),
            "candidate":metrics(env.batch([(exported,x) for x in final]))}
        report["crossBackendAgreement"]={name:compare(report["cpuHoldout"][name]["cases"],
            report["cudaHoldout"][name]["cases"]) for name in ("baseline","candidate")}
    report["elapsedSeconds"]=round(time.monotonic()-start,3)
    (args.out/"g1-cem-report.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print({"cpuBaseline":report["cpuHoldout"]["baseline"]["scoreAndRecover"],
           "cpuCandidate":report["cpuHoldout"]["candidate"]["scoreAndRecover"],
           "holdout":args.holdout,"defaultChanged":False},flush=True)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--backend",choices=["cpu","warp"],default="cpu")
    p.add_argument("--probe",action="store_true",help="Evaluate baseline physics first, without optimization")
    p.add_argument("--iterations",type=int,default=3)
    p.add_argument("--population",type=int,default=8)
    p.add_argument("--contexts",type=int,default=4)
    p.add_argument("--holdout",type=int,default=12)
    p.add_argument("--seed",type=int,default=11)
    p.add_argument("--train-seed",type=int,default=101)
    p.add_argument("--validation-seed",type=int,default=202)
    p.add_argument("--holdout-seed",type=int,default=3419)
    p.add_argument("--out",type=Path,default=Path("artifacts/g1-cem"))
    args=p.parse_args()
    (probe if args.probe else optimize)(args)


if __name__=="__main__":
    main()
