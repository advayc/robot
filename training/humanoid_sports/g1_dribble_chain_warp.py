"""Bounded actual CUDA two-stage dribble probe/CEM with independent oracle banks.

First verify exact chain ABI and actual CUDA paired outcomes. New GPU CEM is
opt-in only after a prior credible probe; no automatic policy promotion. Frozen
first strike, contact-triggered adaptive rebound stage, actual 500 Hz dynamics.
"""
import argparse,hashlib,json
from pathlib import Path
import numpy as np
from .g1_dribble_curriculum import Court,XML,LOWER,UPPER,summary
from .g1_dribble_warp import WarpCourt

TRAIN=(540,541,542,543)
STAGE_LOW=np.r_[LOWER,0.,0.,0.,.24,.20,.38]
STAGE_HIGH=np.r_[UPPER,.20,.5,.08,.6,1.,.62]


def score(cpu,r):return float(cpu.score(r)+60*max(0,r["cycles"]-1)+10*r["maxAfterSecondFloorApexM"])


def compare(cpu,gpu,oracle,first,stage,cases):
    reports={}
    for label,bank in oracle["banks"].items():
        reports[label]={}
        seeds=[r["seed"] for r in bank["twoStage"]["episodes"][:cases]]
        stress=label=="widerStress"
        for name,q in (("fixed",None),("twoStage",stage)):
            native=[cpu.run(first,s,stage2=q,stress=stress,seconds=oracle["seconds"]) for s in seeds]
            cuda=gpu.batch(((first,s,False,q,stress) for s in seeds),seconds=oracle["seconds"])
            agreement=sum(a["cycles"]==b["cycles"] for a,b in zip(native,cuda))
            reports[label][name]={"native":{"summary":summary(native),"episodes":native},
                                  "cuda":{"summary":summary(cuda),"episodes":cuda},"cycleCountAgreement":agreement}
            print(label,name,"native",summary(native),"cuda",summary(cuda),"agreement",agreement,flush=True)
    return reports


def validate_prior(prior,digest,first,stage):
    if prior.get("kind")!="two-stage-dribble-CUDA-probe" or prior.get("modelSha256")!=digest:
        raise ValueError("Prior probe must be exact own two-stage CUDA report")
    if prior.get("metadata",{}).get("backend")!="CUDA MuJoCo Warp" or not prior["metadata"].get("device"):
        raise ValueError("Actual CUDA evidence required")
    if not np.array_equal(prior["frozenFirstStage"],first) or not np.array_equal(prior["candidateStage2"],stage):
        raise ValueError("Probe controller identity mismatch")
    for bank in prior["evaluation"].values():
        for row in bank.values():
            episodes=row["cuda"]["episodes"];n=len(episodes)
            if n<4 or row["cycleCountAgreement"]<.75*n or not all(
                r["valid"] and r["ballRespawns"]==0 and r["maxActuatorLimitExcessNm"]<1e-6 for r in episodes):
                raise ValueError("Closed-loop native/CUDA probe not credible; no GPU CEM")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--oracle",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--cases",type=int,choices=(4,8,12),default=4)
    p.add_argument("--generations",type=int,choices=(0,1,2),default=0)
    p.add_argument("--prior-probe",type=Path)
    p.add_argument("--step-mode",choices=("eager","graph"),default="eager")
    a=p.parse_args()
    oracle=json.loads(a.oracle.read_text());digest=hashlib.sha256(XML.read_bytes()).hexdigest()
    if oracle["modelSha256"]!=digest or oracle["kind"]!="two-stage-dribble-independent-paired-oracle":raise ValueError("Exact native oracle required")
    first=np.asarray(oracle["frozenFirstStage"]);stage=np.asarray(oracle["stage2"])
    if a.generations:
        if not a.prior_probe:raise ValueError("Run actual paired probe before CUDA tuning")
        validate_prior(json.loads(a.prior_probe.read_text()),digest,first,stage)
    cpu=Court();gpu=WarpCourt(cpu,step_mode=a.step_mode)
    a.out.parent.mkdir(parents=True,exist_ok=True)
    report={"schemaVersion":1,"kind":"two-stage-dribble-CUDA-probe","modelSha256":digest,
        "metadata":gpu.metadata,"frozenFirstStage":first.tolist(),"candidateStage2":stage.tolist(),
        "trainSeeds":TRAIN,"train":[],"seconds":oracle["seconds"]}
    if a.generations:
        rng=np.random.default_rng(842);mean=stage.copy();std=(STAGE_HIGH-STAGE_LOW)*.08;best=stage.copy();bestscore=-1e9
        for generation in range(a.generations+1):
            pop=[stage] if generation==0 else np.clip(rng.normal(mean,std,(4,14)),STAGE_LOW,STAGE_HIGH)
            rows=gpu.batch(((first,s,False,q,False) for q in pop for s in TRAIN),seconds=oracle["seconds"])
            ranked=[]
            for i,q in enumerate(pop):
                trials=rows[i*len(TRAIN):(i+1)*len(TRAIN)]
                reward=float(np.mean([score(cpu,r) for r in trials]));ranked.append((reward,q))
                report["train"].append({"generation":generation,"parameters":q.tolist(),"score":reward,"episodes":trials})
                if reward>bestscore:bestscore=reward;best=q.copy()
            if generation:
                ranked.sort(key=lambda x:x[0],reverse=True);elite=np.stack([q for _,q in ranked[:2]])
                mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.02*(STAGE_HIGH-STAGE_LOW))
            a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
        stage=best
        report["candidateStage2"]=stage.tolist()
    report["evaluation"]=compare(cpu,gpu,oracle,first,stage,a.cases)
    a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")

if __name__=="__main__":main()
