"""Reproduce the bounded nominal two-G1 pass controller parameter calibration.

This historical nominal CEM used a preliminary physical hold/recovery objective.
The final candidate must additionally pass all stricter airborne flight,
momentum, acceleration, force and independent validation gates in PassCourt.
Never overwrite the qualified policy automatically.
"""
import argparse,copy,json
from pathlib import Path
import numpy as np
from .g1_basketball_pass import PassCourt
BASE=np.array([.9669461252582531,-1.6285841084200245,1.7428881823565199,.4782258391809993,2.05,.4,.3,-.85,1.5,.055,.6,-.85,1.5,.25])
LOW=np.array([.93,-1.85,1.55,.25,1.65,.18,.12,-1.05,1.34,.035,.45,-1.1,1.3,.10])
HIGH=np.array([1.10,-1.35,1.92,.65,2.35,.55,.45,-.65,1.65,.09,.80,-.62,1.7,.55])


def preliminary_score(r):
    prelim=bool(r["valid"] and r["senderDualHoldFraction"]>=.9 and r["senderHands"]==r["receiverHands"]==2
        and r["exclusiveReceiverDualHoldS"]>=.5 and r["floorContactTicks"]==0 and r["forbiddenBallContactTicks"]==0
        and r["finalBallSpeedMps"]<.12 and min(r["minRootHeightsM"])>.72 and max(r["maxRootTiltsRad"])<.15 and min(r["finalFootPads"])>=6)
    return float(100*prelim+15*r["exclusiveReceiverDualHoldS"]+3*r["peakExclusiveDualHoldS"]+2*r["receiverHands"]
        +r["exclusiveReceiverAnatomicalS"]-10*(r["floorContactTicks"]>0)-10*(r["forbiddenBallContactTicks"]>0)
        -3*r["finalBallSpeedMps"]-20*(min(r["minRootHeightsM"])<.72))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);args=p.parse_args()
    court=PassCourt();rng=np.random.default_rng(615);mean=BASE.copy();std=(HIGH-LOW)*.18
    all_rows=[];best=None
    for generation in range(4):
        pop=np.clip(rng.normal(mean,std,(16,len(mean))),LOW,HIGH)
        if generation==0:pop[0]=BASE
        ranked=[]
        for q in pop:
            court.contract["controller"]["parameters"]=q.tolist()
            row=court.run(0)
            score=preliminary_score(row);ranked.append((score,q));all_rows.append({"generation":generation,"parameters":q.tolist(),"score":score,"episode":row})
            if best is None or score>best[0]:best=(score,q.copy(),row);print("best",generation,score,"strict",row["success"],flush=True)
        ranked.sort(key=lambda x:x[0],reverse=True);elite=np.stack([q for _,q in ranked[:5]])
        mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.02*(HIGH-LOW))
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps({"kind":"nominal-transfer-cem","modelSha256":court.contract["modelSha256"],
        "results":all_rows,"candidateParameters":best[1].tolist(),"candidateNominal":best[2]},separators=(",",":"),allow_nan=False)+"\n")
