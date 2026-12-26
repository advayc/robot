"""Actual two active G1 practice transfers using calibrated volleyball court."""
from __future__ import annotations
import argparse
import json
import hashlib
import mujoco as mj
import numpy as np
from .evaluate import OUT, SPEC, DT, STEPS, HOLD, SWING, RECOVER_READY, RECOVER_HOME, BALL_RADIUS, RAIL_TOP, cubic

START=1.3;DURATION=.3;RETURN_READY=2.15
def simulate(model,c,*,return_active=True,offset=(0.,0.,0.),sender_delta=0.,receiver_delta=0.):
    ready=np.array(c["initial"]["ctrl"]);sender=np.array(c["targets"]["swing"]);home=np.array(c["targets"]["home"]);receiver=ready.copy()
    if return_active:
        receiver[[44,51]]=-1.9;receiver[[47,54]]=1.5
    d=mj.MjData(model);d.qpos[:]=c["initial"]["qpos"];d.qvel[:]=c["initial"]["qvel"];d.ctrl[:]=ready;d.qpos[72:75]+=offset;mj.mj_forward(model,d)
    for target in (ready,sender,home,receiver):
        if (target<model.actuator_ctrlrange[:,0]).any() or (target>model.actuator_ctrlrange[:,1]).any():raise ValueError("Servo target outside original contract")
    ball=model.geom("practice_ball").id;floor=model.geom("floor").id
    hands={model.geom(f"{p}_{s}_rubber_hand_contact").id:f"{p}_{s}" for p in ("a","b") for s in ("left","right")}
    pads=[{model.geom(p+n).id for n in SPEC["footGroups"][s]} for p in ("a_","b_") for s in ("left","right")]
    old=d.qpos[72:75].copy();crosses=[];contact_times={};floor_hit=None;minfeet=[2,2];tilt=[0.,0.];min_height=[2.,2.];endpads=[0,0];valid=True
    samples=[];touches=[]
    for i in range(STEPS):
        t=i*DT;s1=cubic((t-HOLD)/(SWING+sender_delta));s2=cubic(t-RECOVER_READY);s3=cubic((t-RECOVER_HOME)/1.5)
        ctrl=((ready+(sender-ready)*s1)*(1-s2)+ready*s2)*(1-s3)+home*s3
        r1=cubic((t-(START+receiver_delta))/DURATION);r2=cubic((t-RETURN_READY)/.8)
        ctrl[29:]=((ready[29:]+(receiver[29:]-ready[29:])*r1)*(1-r2)+ready[29:]*r2)*(1-s3)+home[29:]*s3
        d.ctrl[:]=ctrl;mj.mj_step(model,d);p=d.qpos[72:75].copy();step=i+1
        grounded=set();ball_any=False;hand_touches=set()
        for ct in d.contact:
            pair=set(map(int,ct.geom))
            if ball in pair:ball_any=True
            if ct.dist>0:continue
            if floor in pair:grounded.update(pair)
            if ball in pair:
                g=next(iter(pair-{ball}));name=hands.get(g,model.geom(g).name or f"unnamed-geom-{g}")
                contact_times.setdefault(name,dict(step=step,position=p.tolist()))
                if g in hands:hand_touches.add(name)
                if g==floor and floor_hit is None:floor_hit=dict(step=step,position=p.tolist())
        if hand_touches:touches.append((step,sorted(hand_touches)))
        if not ball_any:samples.append((step,float(d.qvel[72]),float(p[2])))
        for j,q in enumerate((0,36)):
            minfeet[j]=min(minfeet[j],sum(bool(grounded&g) for g in pads[2*j:2*j+2]))
            endpads[j]=sum(len(grounded&g) for g in pads[2*j:2*j+2])
            tilt[j]=max(tilt[j],float(2*np.arcsin(min(1,np.hypot(d.qpos[q+4],d.qpos[q+5])))))
            min_height[j]=min(min_height[j],float(d.qpos[q+2]))
        if old[0]<0<=p[0] or old[0]>0>=p[0]:
            at=old+(-old[0]/(p[0]-old[0]))*(p-old)
            crosses.append(dict(step=step,direction="toCoral" if p[0]>old[0] else "toBlue",position=at.tolist(),
                clear=bool(at[2]>RAIL_TOP+BALL_RADIUS and abs(at[1])<=1.1-BALL_RADIUS and not any(k.startswith("net_") for k in contact_times) and floor_hit is None)))
        old=p
        if (not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or d.warning.number.any()
            or (d.actuator_force<model.actuator_forcerange[:,0]-.001).any() or (d.actuator_force>model.actuator_forcerange[:,1]+.001).any()
            or abs(d.time-step*DT)>1e-6):
            valid=False;break
    def flight(lo,hi):
        if lo is None or hi is None or hi<=lo:return None
        runs=[]
        for s in samples:
            if lo<s[0]<hi:
                if not runs or runs[-1][-1][0]+1!=s[0]:runs.append([])
                runs[-1].append(s)
        seq=max(runs,key=len,default=[])
        if len(seq)<5:return None
        a=np.array(seq);accel=float(np.polyfit(a[:,0]*DT,a[:,1],1)[0])
        return dict(firstStep=int(a[0,0]),lastStep=int(a[-1,0]),samples=len(a),seconds=float((a[-1,0]-a[0,0])*DT),
                    accelerationMps2=accel,gravityVerified=abs(accel+9.81)<.02)
    first= crosses[0] if crosses else None
    second= crosses[1] if len(crosses)>1 else None
    first_b=min((v["step"] for k,v in contact_times.items() if k in ("b_left","b_right")),default=None)
    last_a_before_b=max((s for s,g in touches if first_b is not None and s<first_b and any(n.startswith("a_") for n in g)),default=None)
    first_a_after_b=min((s for s,g in touches if first_b is not None and s>first_b and any(n.startswith("a_") for n in g)),default=None)
    last_b_before_a=max((s for s,g in touches if first_a_after_b is not None and s<first_a_after_b and any(n.startswith("b_") for n in g)),default=None)
    out_flight=flight(last_a_before_b,first_b);back_flight=flight(last_b_before_a,first_a_after_b)
    both_receiver=bool(first_b and first_a_after_b and all(n in contact_times and first_b<=contact_times[n]["step"]<first_a_after_b for n in ("b_left","b_right")))
    both_sender=all(any(s>=round(HOLD/DT) and (first_b is None or s<first_b) and n in g for s,g in touches) for n in ("a_left","a_right"))
    recovered=bool(valid and step==STEPS and minfeet==[2,2] and min(endpads)>=6 and max(tilt)<.16 and min(min_height)>.65 and all(abs(float(d.qpos[q])-.792)<.015 for q in (2,38)))
    success=bool(recovered and first and second and first["direction"]=="toCoral" and second["direction"]=="toBlue"
        and first["clear"] and second["clear"] and first_b is not None and first["step"]<first_b<second["step"]
        and both_sender and both_receiver and out_flight and out_flight["gravityVerified"] and back_flight and back_flight["gravityVerified"]
        and floor_hit and floor_hit["step"]>second["step"] and -2.05<=floor_hit["position"][0]<0 and abs(floor_hit["position"][1])<=1.1)
    return dict(returnActive=return_active,offsetM=list(offset),senderDurationDeltaS=sender_delta,receiverTimingDeltaS=receiver_delta,valid=valid,success=success,recovered=recovered,
        steps=step,crossings=crosses,firstContacts=contact_times,firstFloor=floor_hit,bothSenderHands=both_sender,bothReceiverHands=both_receiver,
        lastSenderBeforeReceiverStep=last_a_before_b,firstReceiverStep=first_b,lastReceiverBeforeSenderStep=last_b_before_a,firstSenderAfterReceiverStep=first_a_after_b,
        outboundFreeFlight=out_flight,returnFreeFlight=back_flight,minFeet=minfeet,peakTiltRad=tilt,minPelvisHeightM=min_height,endPads=endpads,endPelvisHeightM=d.qpos[[2,38]].tolist())

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--stress",type=int,default=12);a=p.parse_args()
    if not 4<=a.stress<=50:raise ValueError("Bounded 4–50 tests")
    c=json.loads((OUT/"contract.json").read_text());m=mj.MjModel.from_xml_path(str(OUT/"court.xml"))
    nominal=simulate(m,c);repeat=simulate(m,c);negative=simulate(m,c,return_active=False)
    assert nominal==repeat and nominal["success"] and not negative["success"] and negative["recovered"]
    rng=np.random.default_rng(5761)
    trials=[simulate(m,c,offset=(float(rng.uniform(-.002,.002)),float(rng.uniform(-.001,.001)),float(rng.uniform(-.002,.002))),
                     sender_delta=float(rng.uniform(-.01,.01)),receiver_delta=float(rng.uniform(-.02,.02))) for _ in range(a.stress)]
    report=dict(schemaVersion=1,kind="paired-g1-active-exchange",modelSha256=c["modelSha256"],
        baseContractSha256=hashlib.sha256((OUT/"contract.json").read_bytes()).hexdigest(),controller=dict(startS=START,durationS=DURATION,shoulderPitch=-1.9,elbow=1.5,recoverReadyS=RETURN_READY,recoverReadyDurationS=.8),
        nominal=nominal,repeat=repeat,negativeNoReceiverSwing=negative,stress=dict(seed=5761,trials=len(trials),success=sum(r["success"] for r in trials),valid=sum(r["valid"] for r in trials),recovered=sum(r["recovered"] for r in trials),cases=trials))
    (OUT/"exchange.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print(json.dumps(nominal,indent=2));print({k:v for k,v in report["stress"].items() if k!="cases"})
if __name__=="__main__":main()
