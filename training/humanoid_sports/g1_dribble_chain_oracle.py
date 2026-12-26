"""Fixed separate native paired bank for two-stage regulation-ball dribble transfer."""
import argparse,hashlib,json
from pathlib import Path
import numpy as np
from .g1_dribble_curriculum import Court,XML,HIGH,LOW,FEED,summary
CALIBRATED=tuple(range(1120,1132));STRESS=tuple(range(1160,1172))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--chain-report",type=Path,required=True);p.add_argument("--out",type=Path,required=True);a=p.parse_args()
    court=Court();r=json.loads(a.chain_report.read_text())
    digest=hashlib.sha256(XML.read_bytes()).hexdigest()
    if r["modelSha256"]!=digest:raise ValueError("Model mismatch")
    base=np.asarray(r["frozenFirstStage"]);stage2=np.asarray(r["candidateStage2"])
    result={"schemaVersion":1,"kind":"two-stage-dribble-independent-paired-oracle","modelSha256":digest,
        "reset":{"qpos":court.initial_q.tolist(),"qvel":court.initial_v.tolist(),"ctrl":court.ready.tolist()},
        "baseHand":court.base_hand.tolist(),"feedOffset":FEED.tolist(),"highArmTargets":HIGH.tolist(),"lowArmTargets":LOW.tolist(),
        "frozenFirstStage":base.tolist(),"stage2":stage2.tolist(),"seconds":3.6,"banks":{}}
    for label,seeds,stress in (("calibrated",CALIBRATED,False),("widerStress",STRESS,True)):
        result["banks"][label]={}
        for policy,q in (("fixed",None),("twoStage",stage2)):
            rows=[court.run(base,s,stress=stress,stage2=q,seconds=3.6) for s in seeds]
            result["banks"][label][policy]={"summary":summary(rows),"episodes":rows}
            print(label,policy,summary(rows),flush=True)
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,separators=(",",":"),allow_nan=False)+"\n")
