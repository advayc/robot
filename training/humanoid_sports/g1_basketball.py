"""Free-base G1 scripted close-range basketball layup; no learned or real-hardware claim."""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
XML = ROOT/"public/arena/g1-basketball.xml"
POLICY = XML.with_suffix(".json")


def cubic(t):
    t=float(np.clip(t,0.,1.))
    return t*t*(3.-2.*t)


def make_contract():
    """Physically settle G1 to the source-verified cradle before storing episode reset."""
    m=mj.MjModel.from_xml_path(str(XML)); d=mj.MjData(m)
    mj.mj_resetDataKeyframe(m,d,0)
    home=d.ctrl.copy()
    # Ball parked outside robot reach only during off-episode reset preparation.
    d.qpos[36:39]=(3,0,3)
    mj.mj_step(m,d,nstep=1500)
    ready=home.copy()
    for off in (0,6):
        ready[off],ready[off+3],ready[off+4]=-.15,.30,-.15
    for off in (15,22):
        ready[off],ready[off+1],ready[off+3]=-.85,0.,1.5
        ready[off+4]=.6 if off==15 else -.6
    for i in range(1000):
        t=(i+1)/1000
        q=6*t**5-15*t**4+10*t**3
        d.ctrl[:]=home+(ready-home)*q
        mj.mj_step(m,d)
    mj.mj_step(m,d,nstep=500)
    # The ball is initialized once at the physically measured cradle. No
    # constraint/weld or subsequent position/velocity injection is used.
    d.qpos[36:39]=(.37008508032196863,0,.8596416729472895)
    d.qpos[39:43]=(1,0,0,0)
    d.qvel[35:41]=0.
    mj.mj_forward(m,d)
    swing=ready.copy()
    for off in (15,22):
        swing[off],swing[off+3]=-1.8,1.8
    return {
        "schemaVersion":1,"kind":"g1-basketball-scripted-layup",
        "modelSha256":hashlib.sha256(XML.read_bytes()).hexdigest(),
        "timestep":.002,
        "initial":{"qpos":d.qpos.tolist(),"qvel":d.qvel.tolist(),"ctrl":ready.tolist()},
        "controller":{"holdSeconds":.6,"swingSeconds":.45,
                      "recoveryStartSeconds":1.25,"recoverySeconds":1.,
                      "swingCtrl":swing.tolist(),"recoveryCtrl":ready.tolist(),
                      "interpolation":"cubic-smoothstep","ankleFeedback":None},
        "timeoutSeconds":4.6,
        "scoreGate":{"hoopCenter":[.82,0,1.05],"clearanceRadius":.113,
                     "minReleasedSeconds":.02,"requireBothHands":True},
        "upright":{"minRootHeight":.74,"maxRootTilt":.15,"maxRootSpeed":.1,
                   "minFootPads":6},
        "scope":"Scaled close-range simulation drill; scripted servo targets, no locomotion or learned policy."
    }


def run(contract, *, dx=0., dz=0., swing_delta=0.):
    if contract["modelSha256"]!=hashlib.sha256(XML.read_bytes()).hexdigest():
        raise ValueError("Controller/model hash mismatch")
    m=mj.MjModel.from_xml_path(str(XML));d=mj.MjData(m)
    mj.mj_resetData(m,d)
    initial=contract["initial"]
    c=contract["controller"];gate=contract["scoreGate"];upright=contract["upright"]
    # These perturbations are independent evaluation reset conditions only.
    d.qpos[:]=initial["qpos"];d.qpos[36]+=dx;d.qpos[38]+=dz
    d.qvel[:]=initial["qvel"];d.ctrl[:]=initial["ctrl"]
    mj.mj_forward(m,d)
    pre=np.asarray(initial["ctrl"]);swing=np.asarray(c["swingCtrl"]);ready=np.asarray(c["recoveryCtrl"])
    for target in (pre,swing,ready):
        if not np.isfinite(target).all() or np.any(target<m.actuator_ctrlrange[:,0]) or np.any(target>m.actuator_ctrlrange[:,1]):
            raise ValueError("Servo target exceeds original force-limited G1 control envelope")
    ball=m.geom("sports_ball").id
    hands={m.geom("left_rubber_hand_contact").id,m.geom("right_rubber_hand_contact").id}
    floor=m.geom("floor").id
    pads={m.geom(f"{side}_contact_{i}").id for side in ("left","right") for i in range(4)}
    prev=d.qpos[36:39].copy();peak=prev[2];minimum_height=d.qpos[2];max_tilt=0.
    seen=set();last_contact=None;first_contact=None;crossing=None;score=False;hold_both=hold_steps=0
    max_force=0.;valid=True;final_pads=set()
    for i in range(round(contract["timeoutSeconds"]/m.opt.timestep)):
        t=i*m.opt.timestep
        s1=cubic((t-c["holdSeconds"])/(c["swingSeconds"]+swing_delta))
        s2=cubic((t-c["recoveryStartSeconds"])/c["recoverySeconds"])
        d.ctrl[:]=(pre+(swing-pre)*s1)*(1.-s2)+ready*s2
        mj.mj_step(m,d)
        pos=d.qpos[36:39].copy();contact=set();final_pads=set()
        for j,ct in enumerate(d.contact[:d.ncon]):
            if ct.dist>0:continue
            pair={ct.geom1,ct.geom2}
            if ball in pair and pair & hands:
                contact.update(pair & hands)
                force=np.zeros(6);mj.mj_contactForce(m,d,j,force)
                max_force=max(max_force,float(force[0]))
            if floor in pair:final_pads.update(pair & pads)
        if t<c["holdSeconds"]:
            hold_steps+=1;hold_both+=len(contact)==2
        else:
            if contact:
                seen.update(contact);last_contact=float(d.time)
                if first_contact is None:first_contact=last_contact
            if crossing is None and prev[2]>gate["hoopCenter"][2]>=pos[2]:
                f=(prev[2]-gate["hoopCenter"][2])/(prev[2]-pos[2])
                xy=(prev+f*(pos-prev))[:2]
                offset=float(np.linalg.norm(xy-np.asarray(gate["hoopCenter"][:2])))
                gap=None if last_contact is None else float(d.time)-last_contact
                score=bool(len(seen)==2 and gap is not None and gap>gate["minReleasedSeconds"] and offset<=gate["clearanceRadius"])
                crossing={"xy":xy.tolist(),"offsetM":offset,"timeSeconds":float(d.time),
                          "secondsSinceContact":gap,"bothHandsBeforeCrossing":len(seen)==2}
        peak=max(peak,float(pos[2]))
        minimum_height=min(minimum_height,float(d.qpos[2]))
        tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))))
        max_tilt=max(max_tilt,tilt)
        prev=pos
        if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or abs(d.time-(i+1)*m.opt.timestep)>1e-5:
            valid=False;break
        if d.qpos[2]<.45:
            break
    valid=bool(valid and not any(w.number for w in d.warning))
    final_tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))))
    final_speed=float(np.linalg.norm(d.qvel[:6]))
    recovered=bool(valid and d.qpos[2]>=upright["minRootHeight"] and
                   final_tilt<=upright["maxRootTilt"] and final_speed<=upright["maxRootSpeed"] and
                   len(final_pads)>=upright["minFootPads"] and d.time>=contract["timeoutSeconds"]-1e-5)
    return {"resetBallDx":dx,"resetBallDz":dz,"swingDurationDelta":swing_delta,
            "valid":valid,"bothHands":len(seen)==2,"scored":bool(valid and score),
            "recovered":recovered,"holdBothFraction":hold_both/max(1,hold_steps),
            "crossing":crossing,"firstHandContactSeconds":first_contact,"peakBallHeightM":peak,
            "peakHandNormalForceN":max_force,"minimumRootHeightM":minimum_height,
            "maximumRootTiltRad":max_tilt,"finalRootHeightM":float(d.qpos[2]),
            "finalRootTiltRad":final_tilt,"finalRootSpeed":final_speed,
            "finalFootPads":len(final_pads),"elapsedSeconds":float(d.time)}


def evaluate(contract, seed=2719, trials=12):
    if not 4<=trials<=100:
        raise ValueError("Stress-test budget must be 4–100")
    # Parameters are fixed after nominal calibration; independent randomized
    # reset perturbations are reported even when they miss or lose balance.
    nominal=run(contract)
    repeated=run(contract)
    if nominal!=repeated:
        raise RuntimeError("Nominal cold-reset replay is not deterministic")
    negative=json.loads(json.dumps(contract))
    negative["controller"]["swingCtrl"]=contract["initial"]["ctrl"]
    no_swing=run(negative)
    rng=np.random.default_rng(seed)
    perturbations=[run(contract,dx=float(rng.uniform(-.003,.003)),
                       dz=float(rng.uniform(-.002,.002)),
                       swing_delta=float(rng.uniform(-.015,.015))) for _ in range(trials)]
    return {"schemaVersion":1,"kind":"g1-basketball-scripted-evaluation",
            "backend":{"engine":"native MuJoCo","version":mj.__version__,"device":"cpu"},
            "modelSha256":contract["modelSha256"],
            "controllerSha256":hashlib.sha256(json.dumps(contract,sort_keys=True).encode()).hexdigest(),
            "nominal":nominal,"repeat":repeated,"negativeNoSwing":no_swing,
            "stress":{"seed":seed,"trials":trials,"ballXRangeM":[-.003,.003],
                      "ballZRangeM":[-.002,.002],"swingDurationDeltaRangeS":[-.015,.015],
                      "valid":sum(r["valid"] for r in perturbations),
                      "scored":sum(r["scored"] for r in perturbations),
                      "recovered":sum(r["recovered"] for r in perturbations),
                      "scoreAndRecover":sum(r["scored"] and r["recovered"] for r in perturbations),
                      "cases":perturbations}}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report",type=Path,default=Path("artifacts/g1-basketball-evaluation.json"))
    parser.add_argument("--seed",type=int,default=2719)
    parser.add_argument("--trials",type=int,default=12)
    parser.add_argument("--regenerate-controller",action="store_true",
                        help="Regenerate the deterministic reset from the physical cradle preparation")
    args=parser.parse_args()
    if args.regenerate_controller:
        contract=make_contract()
        POLICY.write_text(json.dumps(contract,indent=2)+"\n")
    else:
        contract=json.loads(POLICY.read_text())
    result=evaluate(contract,args.seed,args.trials)
    args.report.parent.mkdir(parents=True,exist_ok=True)
    args.report.write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    print(json.dumps({k:v for k,v in result["stress"].items() if k!="cases"}),flush=True)


if __name__=="__main__":
    main()
