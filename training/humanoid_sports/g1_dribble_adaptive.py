"""Independent follow-through and lateral-interception curriculum for repeated cycles.

Uses the same own regulation-ball scene, fixed incoming reset and physical gates.
No change to the previously qualified one-cycle controller; new adaptive candidate
must improve on a separate held-out bank. Native only until validated CUDA port.
"""
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .g1_dribble_curriculum import Court,XML,LOWER,UPPER,summary

EXTRA_LO=np.array([0.,0.,0.,.24]);EXTRA_HI=np.array([.20,.5,.08,.6])
TRAIN=tuple(range(340,344));HOLD=tuple(range(950,970))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--reference",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--generations",type=int,default=4,choices=range(1,7));p.add_argument("--predictive",action="store_true");args=p.parse_args()
    ref=json.loads(args.reference.read_text());digest=hashlib.sha256(XML.read_bytes()).hexdigest()
    if ref["modelSha256"]!=digest:raise ValueError("Model hash mismatch")
    baseline=np.array(ref["candidateParameters"]);court=Court();rng=np.random.default_rng(4134)
    low=np.r_[LOWER,EXTRA_LO];high=np.r_[UPPER,EXTRA_HI]
    mean=np.r_[baseline,[.06,.10,.02,.38]]
    train,hold=TRAIN,HOLD
    if args.predictive:
        low=np.r_[low,.20,.38];high=np.r_[high,1.,.62];mean=np.r_[mean,.55,.50]
        train=tuple(range(440,444));hold=tuple(range(980,1000))
    std=(high-low)*.16
    best=mean.copy();bestscore=-1e9
    report={"schemaVersion":1,"kind":"adaptive-regulation-ball-repeated-cycle-learning",
      "modelSha256":digest,"backend":"native CPU","baselineParameters":baseline.tolist(),"predictiveStrike":args.predictive,"trainingSeeds":train,"holdoutSeeds":hold,"train":[]}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    for gen in range(args.generations):
        population=np.clip(rng.normal(mean,std,(16,len(mean))),low,high)
        if gen==0:population[0]=mean
        rankings=[]
        for q in population:
            rows=[court.run(q[:8],s,adaptive=q[8:],seconds=3.6) for s in train]
            score=float(np.mean([court.score(r)+15*max(0,r["cycles"]-1) for r in rows]))
            rankings.append((score,q));report["train"].append({"generation":gen,"parameters":q.tolist(),"reward":score,"episodes":rows})
            if score>bestscore:
                bestscore=score;best=q.copy();print("best",gen,score,summary(rows),q.tolist(),flush=True)
        rankings.sort(key=lambda x:x[0],reverse=True);elite=np.stack([q for _,q in rankings[:5]])
        mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.025*(high-low))
        args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
    report["candidateParameters"]=best.tolist();report["holdout"]={}
    for name,q,extra in (("fixed-feedback",baseline,None),("adaptive",best[:8],best[8:])):
        rows=[court.run(q,s,adaptive=extra,seconds=3.6) for s in hold]
        report["holdout"][name]={"summary":summary(rows),"episodes":rows};print(name,summary(rows),flush=True)
    args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")

if __name__=="__main__":main()
