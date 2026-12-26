"""Civilian virtual paired G1 volleyball pass, native MuJoCo reference."""
from __future__ import annotations
import argparse
import hashlib
import json
import xml.etree.ElementTree as ET
from pathlib import Path
import mujoco as mj
import numpy as np
from training.humanoid_defense.court import ROOT, SOURCE, HULLS, SPEC, build, text
from training.humanoid_defense.evaluate import GUARD_ONE

OUT = ROOT / "public/humanoid-pass"
DT = .002
STEPS = 3000
BALL_RADIUS = .105
RAIL_TOP = 1.004
BLUE_SHIFT = .10
RESET_BALL = (.37008508 - .7 + BLUE_SHIFT, 0., .86564167)
HOLD = .6
SWING = .40
RECOVER_READY = 1.3
RECOVER_HOME = 3.2

def digest(data): return hashlib.sha256(data).hexdigest()
def canonical(obj): return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
def cubic(t):
    t = min(1., max(0., t))
    return t*t*(3.-2.*t)
def quintic(t): return t*t*t*(10+t*(-15+6*t))

def model_xml():
    root = ET.fromstring(build())
    root.set("model", "paired_humanoid_pass")
    root.find("option").set("gravity", "0 0 -9.81")
    world = root.find("worldbody")
    ball = world.find("body[@name='practice_ball']")
    ball.set("pos", "3 0 3")
    ball.find("geom").attrib.update(size=".105", mass=".27", rgba=".95 .96 .98 1", friction=".7 .015 .001",
                                   solref=".008 .65", solimp=".95 .99 .002")
    root.remove(root.find("equality"))
    contact=root.find("contact")
    if contact is None:contact=ET.SubElement(root,"contact")
    # Fit ONLY the ball-floor spring-damper pair to FIVB indoor-ball rebound.
    # Robot-floor, robot-ball and net-ball contact parameters are unchanged.
    ET.SubElement(contact,"pair",geom1="floor",geom2="practice_ball",condim="3",
                  solref="-116000 -63",solimp=".95 .99 .001",friction=".7 .7 .015 .001 .001")
    # Physical, ball-only proxy for the visual grid, not a flexible net model.
    ET.SubElement(world, "geom", name="net_ball_surface", type="box", pos="0 0 .788",
                  size=".008 1.075 .188", rgba=".3 .4 .5 .1", contype="2",
                  conaffinity="4", friction=".4 .01 .001", solref=".02 1")
    key = root.find("keyframe/key")
    qpos = [float(v) for v in key.get("qpos").split()]
    qpos[72:75] = [3., 0., 3.]
    key.set("qpos", text(qpos))
    return "\n".join(line.rstrip() for line in ET.tostring(root, encoding="unicode").splitlines()) + "\n"

def prepare(model):
    """Off-episode physical settle, then initialize exactly one reset state."""
    d = mj.MjData(model)
    mj.mj_resetDataKeyframe(model, d, 0)
    home = np.array(SPEC["home"]*2)
    ready = home.copy()
    for off in (0, 6): ready[off], ready[off+3], ready[off+4] = -.15, .30, -.15
    for off in (15, 22):
        ready[off], ready[off+1], ready[off+3] = -.85, 0., 1.5
        ready[off+4] = .6 if off == 15 else -.6
    ready[29:] = GUARD_ONE
    mj.mj_step(model,d,nstep=1500)
    for i in range(1000):
        d.ctrl[:] = home + (ready-home)*quintic((i+1)/1000)
        mj.mj_step(model,d)
    mj.mj_step(model,d,nstep=500)
    # Reset placement only, not part of the measured trial.
    d.qpos[0] += BLUE_SHIFT
    d.qpos[72:75] = RESET_BALL
    d.qpos[75:79] = [1,0,0,0]
    d.qvel[70:] = 0.
    d.ctrl[:] = ready
    swing = ready.copy()
    for off in (15,22): swing[off],swing[off+3] = -1.8,1.6
    return dict(schemaVersion=1,kind="paired-g1-scripted-pass",
                timestep=DT,steps=STEPS,modelSha256=digest(model_xml().encode()),
                sourceSha256=digest(SOURCE.read_bytes()),hullSha256=digest(HULLS.read_bytes()),
                sourceRevision=SPEC["sourceRevision"],ballRadiusM=BALL_RADIUS,ballMassKg=.27,gravityMps2=[0.,0.,-9.81],
                initial=dict(qpos=d.qpos.tolist(),qvel=d.qvel.tolist(),ctrl=ready.tolist()),
                targets=dict(swing=swing.tolist(),home=home.tolist()),
                timing=dict(hold=HOLD,swing=SWING,recoverReady=RECOVER_READY,recoverHome=RECOVER_HOME),
                gate=dict(railTopM=RAIL_TOP,halfCourtWidthM=1.1,courtLengthM=2.05),
                scope="Scripted cradle-to-guard practice pass, not a full match or learned policy.")

def simulate(model,c,*,active=True,dx=0.,dz=0.,dy=0.,duration_delta=0.):
    d=mj.MjData(model)
    d.qpos[:]=c["initial"]["qpos"];d.qvel[:]=c["initial"]["qvel"]
    d.qpos[72:75]+=np.array([dx,dy,dz]);d.ctrl[:]=c["initial"]["ctrl"]
    mj.mj_forward(model,d)
    ready=np.array(c["initial"]["ctrl"]);swing=np.array(c["targets"]["swing"] if active else ready)
    home=np.array(c["targets"]["home"])
    for target in (ready,swing,home):
        if not np.isfinite(target).all() or (target<model.actuator_ctrlrange[:,0]).any() or (target>model.actuator_ctrlrange[:,1]).any():
            raise ValueError("Target outside original force-limited G1 position contract")
    ball=model.geom("practice_ball").id;floor=model.geom("floor").id
    names=[f"{p}_{s}_rubber_hand_contact" for p in ("a","b") for s in ("left","right")]
    hands={model.geom(n).id:n for n in names}
    pad_groups=[{model.geom(p+n).id for n in SPEC["footGroups"][s]} for p in ("a_","b_") for s in ("left","right")]
    min_feet=[2,2];max_tilt=[0.,0.];min_height=[2.,2.]
    peak=float(d.qpos[74]);cross=None;first={};last_sender=None;active_sender=set();first_floor=None
    prev=d.qpos[72:75].copy();valid=True;hold_both=0;end_pads=[0,0];free_samples=[]
    for i in range(STEPS):
        t=i*DT;s1=cubic((t-HOLD)/(SWING+duration_delta));s2=cubic((t-RECOVER_READY));s3=cubic((t-RECOVER_HOME)/1.5)
        d.ctrl[:]=((ready+(swing-ready)*s1)*(1-s2)+ready*s2)*(1-s3)+home*s3
        mj.mj_step(model,d)
        step=i+1;pos=d.qpos[72:75].copy()
        pads=set();sender=set();ball_contact=False
        for ct in d.contact:
            pair=set(map(int,ct.geom))
            if ball in pair:ball_contact=True
            if ct.dist>0:continue
            if floor in pair:pads.update(pair)
            if ball in pair:
                other=next(iter(pair-{ball}));name=model.geom(other).name or f"unnamed-geom-{other}"
                first.setdefault(name,{"step":step,"position":pos.tolist()})
                if name.startswith("a_") and other in hands:sender.add(name)
                if other==floor and first_floor is None:first_floor={"step":step,"position":pos.tolist()}
        if not ball_contact:free_samples.append((step,float(d.qvel[72]),float(pos[2])))
        if t<HOLD and len(sender)==2:hold_both+=1
        if t>=HOLD and sender:
            active_sender.update(sender);last_sender=step
        if prev[0]<0<=pos[0] and cross is None:
            at=prev+((-prev[0])/(pos[0]-prev[0]))*(pos-prev)
            net_before=any(n.startswith("net_") for n in first)
            # Crossing counts only if the entire ball is above the physical rail,
            # within court, after a real sender touch. Measure separation before receipt.
            clean=bool(at[2]>RAIL_TOP+BALL_RADIUS and abs(at[1])<=1.1-BALL_RADIUS
                       and len(active_sender)==2 and last_sender is not None
                       and not net_before and first_floor is None)
            cross=dict(step=step,position=at.tolist(),lastSenderStep=last_sender,clean=clean)
        prev=pos;peak=max(peak,float(pos[2]))
        for j,q in enumerate((0,36)):
            min_feet[j]=min(min_feet[j],sum(bool(pads&g) for g in pad_groups[2*j:2*j+2]))
            end_pads[j]=sum(len(pads&g) for g in pad_groups[2*j:2*j+2])
            max_tilt[j]=max(max_tilt[j],float(2*np.arcsin(min(1.,np.hypot(d.qpos[q+4],d.qpos[q+5])))))
            min_height[j]=min(min_height[j],float(d.qpos[q+2]))
        if (not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or d.warning.number.any()
            or not np.all(d.actuator_force>=model.actuator_forcerange[:,0]-.001)
            or not np.all(d.actuator_force<=model.actuator_forcerange[:,1]+.001)
            or abs(d.time-step*DT)>1e-6):
            valid=False;break
    recv=[n for n in names[2:] if cross is not None and n in first and first[n]["step"]>cross["step"]
          and last_sender is not None and first[n]["step"]-last_sender>=5
          and (first_floor is None or first[n]["step"]<first_floor["step"])]
    recovered=bool(valid and step==STEPS and min_feet==[2,2] and max(max_tilt)<.16
                   and min(min_height)>.65 and min(end_pads)>=6
                   and all(abs(float(d.qpos[q])-.792)<.015 for q in (2,38)))
    first_receipt=min((first[n]["step"] for n in recv),default=0)
    flight_runs=[]
    for sample in free_samples:
        if last_sender is not None and last_sender<sample[0]<first_receipt:
            if not flight_runs or sample[0]!=flight_runs[-1][-1][0]+1:flight_runs.append([])
            flight_runs[-1].append(sample)
    longest=max(flight_runs,key=len,default=[])
    flight=None
    if len(longest)>=5:
        a=np.array(longest);accel=float(np.polyfit(a[:,0]*DT,a[:,1],1)[0])
        flight=dict(firstStep=int(a[0,0]),lastStep=int(a[-1,0]),samples=len(a),seconds=float((a[-1,0]-a[0,0])*DT),
                    accelerationMps2=accel,verticalVelocityMps=[float(a[0,1]),float(a[-1,1])],
                    verticalPositionM=[float(a[0,2]),float(a[-1,2])],gravityVerified=abs(accel+9.81)<.02)
    success=bool(recovered and cross and cross["clean"] and len(recv)==2 and flight and flight["gravityVerified"]
                 and first_floor and 0<first_floor["position"][0]<=2.05 and abs(first_floor["position"][1])<=1.1)
    return dict(active=active,resetOffsetM=[dx,dy,dz],durationDeltaS=duration_delta,valid=valid,
                success=success,recovered=recovered,steps=step,holdBothSteps=hold_both,
                senderHands=sorted(active_sender),crossing=cross,receiverHands=recv,lastSenderStep=last_sender,firstContacts=first,
                firstFloor=first_floor,freeFlight=flight,peakBallHeightM=peak,minFeet=min_feet,peakTiltRad=max_tilt,
                minPelvisHeightM=min_height,endPads=end_pads,endPelvisHeightM=d.qpos[[2,38]].tolist())

def floor_rebound(model,c, height=1.0):
    """Idealized drop, same 2ms integrated model and calibrated floor pair."""
    d=mj.MjData(model);d.qpos[:]=c["initial"]["qpos"];d.qvel[:]=c["initial"]["qvel"];d.ctrl[:]=c["initial"]["ctrl"]
    ball=model.geom("practice_ball").id;floor=model.geom("floor").id
    d.qpos[72:75]=[1.8,.7,height+BALL_RADIUS];d.qvel[70:]=0;mj.mj_forward(model,d)
    first=last=None;peak=0.;peak_force=0.;post=None;force_samples=[]
    for step in range(1,1001):
        mj.mj_step(model,d);touch=False
        for i,ct in enumerate(d.contact):
            if set(ct.geom)=={ball,floor} and ct.dist<=0:
                touch=True;force=np.zeros(6);mj.mj_contactForce(model,d,i,force)
                peak_force=max(peak_force,float(force[0]));force_samples.append([step,float(force[0])])
        if touch:
            if first is None:first=step
            last=step
        elif first is not None:
            if post is None:post=float(d.qvel[72])
            peak=max(peak,float(d.qpos[74])-BALL_RADIUS)
            if d.qvel[72]<0:break
    assert first and last and post is not None and not d.warning.number.any()
    return dict(dropHeightM=height,reboundM=peak,peakSampledNormalForceN=peak_force,firstContactStep=first,lastContactStep=last,
                postVelocityMps=post,forceSamples=force_samples,
                referenceRangeM=[.60,.66],referenceForceRangeN=[387.5,402.5],
                matchedNominalSpec=bool(.60<=peak<=.66 and 387.5<=peak_force<=402.5))

def physics_probes(model,c):
    # Independent isolated physical drop (not part of a scored trial).
    d=mj.MjData(model);d.qpos[:]=c["initial"]["qpos"];d.qvel[:]=c["initial"]["qvel"];d.ctrl[:]=c["initial"]["ctrl"]
    ball=model.geom("practice_ball").id
    assert np.allclose(model.opt.gravity,[0,0,-9.81]) and np.isclose(model.geom_size[ball,0],.105)
    assert np.isclose(model.body_mass[model.geom_bodyid[ball]],.27)
    d.qpos[72:75]=[1.8,.7,1.5];d.qvel[70:]=0;mj.mj_forward(model,d)
    points=[]
    for step in range(1,101):
        mj.mj_step(model,d)
        assert not any(ball in ct.geom for ct in d.contact)
        points.append([step*DT,float(d.qpos[74]),float(d.qvel[72])])
    accel=float(np.polyfit(np.array(points)[:,0],np.array(points)[:,2],1)[0])
    assert abs(accel+9.81)<.02
    # Low ball hits the rigid collision proxy (no fictitious through-net score).
    d=mj.MjData(model);d.qpos[:]=c["initial"]["qpos"];d.qvel[:]=c["initial"]["qvel"];d.ctrl[:]=c["initial"]["ctrl"]
    d.qpos[72:75]=[-.25,.8,.88];d.qvel[70:]=[1.5,0,0,0,0,0];mj.mj_forward(model,d)
    net=model.geom("net_ball_surface").id
    hit=None
    for step in range(1,151):
        mj.mj_step(model,d)
        if any({ball,net}==set(ct.geom) and ct.dist<=0 for ct in d.contact):
            hit=dict(step=step,ballPosition=d.qpos[72:75].tolist(),ballVelocity=d.qvel[70:73].tolist())
            break
    assert hit and hit["ballPosition"][0]<0
    bounce=floor_rebound(model,c)
    assert bounce["matchedNominalSpec"]
    comparison=[]
    # Preserve a reproducible pre-calibration damping failure and rejected
    # candidate values; all use the same actual one-meter solver drop.
    for ref in (None,(-110000.,-60.),(-130000.,-60.)):
        candidate=ET.fromstring(model_xml())
        contact=candidate.find("contact")
        pair=next(p for p in contact.findall("pair") if p.get("geom1")=="floor" and p.get("geom2")=="practice_ball")
        if ref is None:contact.remove(pair)
        else:pair.set("solref",text(ref))
        old=mj.MjModel.from_xml_string(ET.tostring(candidate,encoding="unicode"))
        comparison.append(dict(solref=ref,measurement=floor_rebound(old,c)))
    return dict(ballMassKg=.27,ballRadiusM=.105,gravityMps2=model.opt.gravity.tolist(),
                floorRebound=bounce,floorCalibrationComparisons=comparison,ballFloorPair=dict(solref=[-116000,-63],solimp=[.95,.99,.001]),
                neighboringDropChecks=[floor_rebound(model,c,.99),floor_rebound(model,c,1.01)],
                drop=dict(samples=points,accelerationMps2=accel,simulationSeconds=.2),
                lowNetContact=hit,dragMode="None; rigid sphere under Earth gravity; spring-damper contacts; nominal floor rebound/force fitted to FIVB reference, not a calibrated inflated-shell or robot/net material model.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--stress",type=int,default=12)
    args=p.parse_args()
    if not 4<=args.stress<=50:raise ValueError("Use 4–50 held-out cases")
    xml=model_xml();m=mj.MjModel.from_xml_string(xml)
    assert (m.nq,m.nv,m.nu,m.neq)==(79,76,58,0)
    c=prepare(m)
    probes=physics_probes(m,c)
    nominal=simulate(m,c);repeat=simulate(m,c);negative=simulate(m,c,active=False)
    assert nominal==repeat and nominal["success"] and not negative["success"] and negative["recovered"]
    rng=np.random.default_rng(7216)
    # Fixed post-calibration perturbations, all outcomes retained (including misses).
    cases=[simulate(m,c,dx=float(rng.uniform(-.002,.002)),dy=float(rng.uniform(-.001,.001)),
                    dz=float(rng.uniform(-.002,.002)),duration_delta=float(rng.uniform(-.01,.01))) for _ in range(args.stress)]
    calibration=[]
    for elbow,duration in ((1.6,.25),(1.8,.35)):
        variant=json.loads(json.dumps(c))
        variant["targets"]["swing"][18]=variant["targets"]["swing"][25]=elbow
        calibration.append(dict(elbowRad=elbow,swingSeconds=duration,
                                result=simulate(m,variant,duration_delta=duration-SWING)))
    report=dict(schemaVersion=1,kind="paired-g1-pass-evaluation",engine=f"Native MuJoCo {mj.__version__} CPU",
                modelSha256=c["modelSha256"],contractSha256=digest(canonical(c)),contractFileSha256=digest((json.dumps(c,indent=2,allow_nan=False)+"\n").encode()),nominal=nominal,physicsProbes=probes,
                repeat=repeat,negativeNoSwing=negative,calibrationComparisons=calibration,stress=dict(seed=7216,trials=len(cases),
                valid=sum(r["valid"] for r in cases),success=sum(r["success"] for r in cases),
                recovered=sum(r["recovered"] for r in cases),cases=cases))
    OUT.mkdir(exist_ok=True)
    (OUT/"court.xml").write_text(xml)
    (OUT/"contract.json").write_text(json.dumps(c,indent=2,allow_nan=False)+"\n")
    (OUT/"report.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print(json.dumps({k:v for k,v in report.items() if k not in ("repeat","stress")},indent=2))
    print({k:v for k,v in report["stress"].items() if k!="cases"})
if __name__=="__main__":main()
