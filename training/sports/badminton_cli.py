"""Learn a bounded planar badminton return policy from MuJoCo rollouts."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
import time

import mujoco
import numpy as np

from .badminton import Badminton, SPEED, HEIGHT, ACTION_HEIGHT, ACTION_DELAY, PHYSICS_CONTRACT, action, digest
from .cli import write

INITIAL = np.array([[2.05,0.,0.],[.27,0.,0.]])


def cases(env, contexts, coefficients):
    return [env.rollout(v,z,*action(coefficients,v,z)) for v,z in contexts]


def stats(rows):
    return {"scored":sum(r.scored for r in rows),"trials":len(rows),
            "valid_trials":sum(r.valid for r in rows),
            "contact_trials":sum(r.contact for r in rows),
            "active_contact_trials":sum(r.active_contact for r in rows),
            "mean_reward":float(np.mean([r.reward for r in rows])),
            "cases":[asdict(r) for r in rows]}


def holdout(env, coefficients, seed, count):
    rng = np.random.default_rng(seed)
    contexts = list(zip(rng.uniform(*SPEED,count),rng.uniform(*HEIGHT,count)))
    random = [env.rollout(v,z,rng.uniform(*ACTION_HEIGHT),rng.uniform(*ACTION_DELAY)) for v,z in contexts]
    return {"seed":seed,"learned":stats(cases(env,contexts,coefficients)),
            "constant":stats(cases(env,contexts,INITIAL)),"uniform_random":stats(random)}


def train(args):
    if not 1<=args.iterations<=100 or not 8<=args.population<=128 or not 3<=args.grid<=7:
        raise ValueError("Unsupported training budget")
    if not 8<=args.holdout<=1000 or args.seed==args.holdout_seed:
        raise ValueError("Invalid independent holdout configuration")
    env, rng = Badminton(),np.random.default_rng(args.seed)
    speeds=np.linspace(*SPEED,args.grid)
    heights=np.linspace(*HEIGHT,args.grid)
    train_x=list((v,z) for v in speeds for z in heights)
    val_x=list((v,z) for v in (speeds[:-1]+speeds[1:])/2 for z in (heights[:-1]+heights[1:])/2)
    mean,best=INITIAL.copy(),INITIAL.copy()
    std=np.array([[.16,.15,.14],[.06,.045,.045]])
    best_quality=float(np.mean([r.reward for r in cases(env,val_x,best)]))
    initial_quality=best_quality
    history=[]
    started=time.monotonic()
    for i in range(args.iterations):
        population=rng.normal(mean,std,size=(args.population,2,3))
        population[:2]=(mean,best)
        rewards=np.array([np.mean([r.reward for r in cases(env,train_x,c)]) for c in population])
        elite=population[np.argsort(-rewards,kind="stable")[:max(2,args.population//5)]]
        mean=.2*mean+.8*elite.mean(axis=0)
        std=np.maximum(np.array([[.003,.003,.003],[.001,.001,.001]]),.2*std+.8*elite.std(axis=0))
        candidates=[mean,*elite[:3]]
        quality=np.array([np.mean([r.reward for r in cases(env,val_x,c)]) for c in candidates])
        ix=int(np.argmax(quality))
        if quality[ix]>best_quality:
            best,best_quality=candidates[ix].copy(),float(quality[ix])
        history.append({"iteration":i+1,"mean_train_reward":float(rewards.mean()),
                        "best_train_reward":float(rewards.max()),
                        "best_validation_reward":best_quality,
                        "rollouts":args.population*len(train_x)+len(candidates)*len(val_x)})
        print(history[-1],flush=True)
    metadata={"backend":"cpu-mujoco","mujoco":mujoco.__version__,"device":"cpu"}
    policy={"schemaVersion":1,"kind":"badminton-return-policy","method":"cross-entropy-contextual-bandit",
            "modelSha256":digest(),"coefficients":best.tolist(),
            "observation":[{"name":"incomingSpeedMps","min":6.,"max":9.,"center":7.5,"scale":1.5},
                           {"name":"incomingHeightMeters","min":2.5,"max":2.9,"center":2.7,"scale":.2}],
            "action":[{"name":"racketHeightMeters","min":ACTION_HEIGHT[0],"max":ACTION_HEIGHT[1]},
                      {"name":"strokeDelaySeconds","min":ACTION_DELAY[0],"max":ACTION_DELAY[1]}],
            "trainingBackend":metadata,"physicsContract":PHYSICS_CONTRACT}
    policy_file=args.out/"badminton-policy.json"
    write(policy_file,policy)
    export=json.loads(policy_file.read_text())
    report={"schemaVersion":1,"kind":"badminton-return-evaluation","modelSha256":digest(),
            "policy":export,"backend":metadata,
            "training":{"seed":args.seed,"contexts":train_x,"validationContexts":val_x,
                        "population":args.population,"iterations":args.iterations,
                        "initialCoefficients":INITIAL.tolist(),"initialValidationReward":initial_quality,
                        "history":history,"totalRollouts":len(val_x)+sum(h["rollouts"] for h in history)},
            "cpuHoldout":holdout(env,export["coefficients"],args.holdout_seed,args.holdout)}
    report["elapsedSeconds"]=round(time.monotonic()-started,3)
    write(args.out/"badminton-report.json",report)
    print({k:(v["scored"],v["trials"]) for k,v in report["cpuHoldout"].items() if isinstance(v,dict)},flush=True)


def evaluate(args):
    policy=json.loads(args.evaluate_policy.read_text())
    if policy.get("kind")!="badminton-return-policy" or policy.get("schemaVersion")!=1:
        raise ValueError("Unsupported policy schema")
    if policy.get("physicsContract")!=PHYSICS_CONTRACT:
        raise ValueError("Policy is incompatible with this badminton physics contract")
    if policy.get("modelSha256")!=digest():
        raise ValueError("Policy is incompatible with this exact model")
    if not 8<=args.holdout<=1000:
        raise ValueError("Unsupported holdout budget")
    action(policy["coefficients"],7.5,2.7)
    report=holdout(Badminton(),policy["coefficients"],args.holdout_seed,args.holdout)
    write(args.out/"badminton-evaluation.json",{"schemaVersion":1,"backend":"cpu-mujoco",
          "modelSha256":digest(),"policy":policy,"cpuHoldout":report})
    print({k:(v["scored"],v["trials"]) for k,v in report.items() if isinstance(v,dict)},flush=True)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--iterations",type=int,default=14)
    p.add_argument("--population",type=int,default=32)
    p.add_argument("--grid",type=int,default=3)
    p.add_argument("--seed",type=int,default=17)
    p.add_argument("--holdout-seed",type=int,default=3271)
    p.add_argument("--holdout",type=int,default=60)
    p.add_argument("--out",type=Path,default=Path("artifacts/sports/badminton"))
    p.add_argument("--evaluate-policy",type=Path,default=None,
                   help="Evaluate exact exported policy instead of training")
    args=p.parse_args()
    (evaluate if args.evaluate_policy else train)(args)


if __name__=="__main__":
    main()
