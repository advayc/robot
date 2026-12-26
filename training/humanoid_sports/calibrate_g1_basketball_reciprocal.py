"""Reproduce bounded receiver-only nominal reciprocal CEM; never promote automatically."""
import argparse,json
from pathlib import Path
import numpy as np
from .g1_basketball_reciprocal import ReciprocalCourt
LOW=np.array([-.92,1.32,.035,.45,-1.03,1.30,.12])
HIGH=np.array([-.62,1.65,.09,.8,-.62,1.68,.55])

def score(r):
    if not r.get("returnAttempted"):return -1000.
    a=r["return"]
    preliminary=bool(r["valid"] and a["senderBothHoldFraction"]>=.9 and a["freeFlightS"] is not None and a["freeFlightS"]>.02
        and a["floorContactTicks"]==0 and a["forbiddenBallContactTicks"]==0 and a["exclusiveReceiverDualHoldS"]>=.5
        and a["finalBallSpeedMps"]<.12 and min(a["minRootHeightsM"])>.72 and max(a["maxRootTiltsRad"])<.15)
    return float(100*preliminary+15*a["exclusiveReceiverDualHoldS"]+3*a["peakDualHoldS"]
        -min(50,a["forbiddenBallContactTicks"]*.15)-20*(a["floorContactTicks"]>0)-3*a["finalBallSpeedMps"]-20*(min(a["minRootHeightsM"])<.72))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);args=p.parse_args()
    court=ReciprocalCourt();base=court.forward.copy();mean=base[7:].copy();std=(HIGH-LOW)*.2;rng=np.random.default_rng(164)
    all_rows=[];best=None
    for epoch in range(4):
        pop=np.clip(rng.normal(mean,std,(8,7)),LOW,HIGH)
        if epoch==0:pop[0]=mean;pop[1]=[-.75,1.5,.055,.6,-.85,1.5,.28]
        ranked=[]
        for x in pop:
            q=base.copy();q[7:]=x;court.c["reverseParameters"]=q.tolist();r=court.run(0);sc=score(r)
            ranked.append((sc,x));all_rows.append({"generation":epoch,"parameters":q.tolist(),"score":sc,"episode":r})
            if best is None or sc>best[0]:best=(sc,q.copy(),r);print("best",epoch,sc,"strict",r["success"],flush=True)
        ranked.sort(key=lambda x:x[0],reverse=True);elite=np.stack([q for _,q in ranked[:3]])
        mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.02*(HIGH-LOW))
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps({"kind":"nominal-reciprocal-receiver-cem","results":all_rows,"candidateParameters":best[1].tolist(),"candidateNominal":best[2]},separators=(",",":"),allow_nan=False)+"\n")
