"""Freeze the first-hit controller and learn a separate real rebound strike stage.

Not a state-reset trick: every trial runs the complete physical episode from the
same fixed feed; only the controller parameters switch after actual first floor
contact. Reward explicitly prioritizes multiple full cycles and next rebound
height. Independent holdout determines whether the extra stage is useful.
"""
import argparse,hashlib,json
from pathlib import Path
import numpy as np
from .g1_dribble_curriculum import Court,XML,LOWER,UPPER,summary
TRAIN=tuple(range(540,544));HOLD=tuple(range(1080,1100))

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--reference",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--generations",type=int,default=4,choices=range(1,7));args=p.parse_args()
    ref=json.loads(args.reference.read_text());digest=hashlib.sha256(XML.read_bytes()).hexdigest()
    if ref["modelSha256"]!=digest:raise ValueError("Model hash mismatch")
    baseline=np.array(ref["candidateParameters"]);court=Court();rng=np.random.default_rng(7483)
    low=np.r_[LOWER,0.,0.,0.,.24,.20,.38];high=np.r_[UPPER,.20,.5,.08,.6,1.,.62]
    mean=np.r_[baseline,[.06,.1,.04,.38,.50,.50]];std=(high-low)*.20
    best=mean.copy();bestscore=-1e9
    report={"schemaVersion":1,"kind":"separate-rebound-strike-stage-curriculum","modelSha256":digest,
       "backend":"MuJoCo native CPU","frozenFirstStage":baseline.tolist(),"trainingSeeds":TRAIN,"holdoutSeeds":HOLD,"train":[]}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    for gen in range(args.generations):
        population=np.clip(rng.normal(mean,std,(16,14)),low,high)
        if gen==0:population[0]=mean
        rankings=[]
        for q in population:
            rows=[court.run(baseline,s,stage2=q,seconds=3.6) for s in TRAIN]
            score=float(np.mean([court.score(r)+60*max(0,r["cycles"]-1)+10*r["maxAfterSecondFloorApexM"] for r in rows]))
            rankings.append((score,q));report["train"].append({"generation":gen,"parameters":q.tolist(),"reward":score,"episodes":rows})
            if score>bestscore:
                bestscore=score;best=q.copy();print("best",gen,score,summary(rows),q.tolist(),flush=True)
        rankings.sort(key=lambda x:x[0],reverse=True);elite=np.stack([q for _,q in rankings[:5]])
        mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.025*(high-low))
        args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
    report["candidateStage2"]=best.tolist();report["holdout"]={}
    for label,stage in (("fixed-feedback",None),("separate-rebound-stage",best)):
        rows=[court.run(baseline,s,stage2=stage,seconds=3.6) for s in HOLD]
        report["holdout"][label]={"summary":summary(rows),"episodes":rows}
        print(label,summary(rows),flush=True)
    args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")

if __name__=="__main__":main()
