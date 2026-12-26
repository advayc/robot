"""Continuously simulate an actual A→B→A basketball transfer, no mid-episode reset.

The first qualified transfer is unchanged; prepare the captured ball through
servo-only motion, then swap the actual physical sender/receiver roles.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np
from .g1_basketball_pass import PassCourt,ROOT,XML,POLICY,smooth
CONTRACT=ROOT/"public/arena/g1-basketball-reciprocal.json"


class ReciprocalCourt:
    def __init__(self,contract=None):
        self.court=PassCourt();self.c=contract or json.loads(CONTRACT.read_text())
        if self.c["modelSha256"]!=hashlib.sha256(XML.read_bytes()).hexdigest() or self.c["firstPassPolicySha256"]!=hashlib.sha256(POLICY.read_bytes()).hexdigest():raise ValueError("Reciprocal source mismatch")
        self.m,self.d=self.court.m,self.court.d
        self.ready=np.asarray(self.court.contract["sourceCradle"]["initial"]["ctrl"])
        self.forward=np.asarray(self.court.contract["controller"]["parameters"])

    def contacts(self):
        m,d,c=self.m,self.d,self.court
        named=[set(),set()];anatomical=[False,False];floor=False;forbidden=False
        force=np.zeros((2,2));pads=[set(),set()]
        for j,ct in enumerate(d.contact[:d.ncon]):
            if ct.dist>0:continue
            pair={ct.geom1,ct.geom2}
            for k in (0,1):
                if c.floor in pair:pads[k].update(pair&c.pads[k])
            if c.ball not in pair:continue
            g=ct.geom2 if ct.geom1==c.ball else ct.geom1
            if g==c.floor:floor=True
            elif g in c.anatomy[0] or g in c.anatomy[1]:
                k=0 if g in c.anatomy[0] else 1;anatomical[k]=True
                hand=c.sender_hands if k==0 else c.receiver_hands
                if g in hand:
                    h=hand.index(g);named[k].add(h)
                    f=np.zeros(6);mj.mj_contactForce(m,d,j,f);force[k,h]=max(force[k,h],float(f[0]))
            else:forbidden=True
        return named,anatomical,floor,forbidden,force,pads

    def update_diagnostics(self,diagnostics,force,pads):
        m,d=self.m,self.d
        diagnostics["peak"]=np.maximum(diagnostics["peak"],force)
        diagnostics["endForce"]=force
        diagnostics["pads"]=list(map(len,pads))
        diagnostics["maxExcess"]=max(diagnostics["maxExcess"],float(np.max(np.maximum(d.actuator_force-m.actuator_forcerange[:,1],m.actuator_forcerange[:,0]-d.actuator_force))))
        for k in (0,1):
            q=d.qpos[36*k:36*k+7]
            diagnostics["height"][k]=min(diagnostics["height"][k],q[2])
            diagnostics["tilt"][k]=max(diagnostics["tilt"][k],math.acos(float(np.clip(1-2*(q[4]**2+q[5]**2),-1,1))))
        diagnostics["valid"]&=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and np.isfinite(d.actuator_force).all())

    def run(self,seed=0,*,stress=False,negative=None,trace=None):
        if negative not in (None,"no-return-release","fixed-return-receiver"):raise ValueError("Unknown negative")
        m,d=self.m,self.d;first=self.court.run(seed,stress=stress,trace=trace)
        result={"seed":int(seed),"stress":stress,"negative":negative,"firstPass":first,"success":False,"ballRespawns":0}
        if not first["success"]:return {**result,"returnAttempted":False,"valid":first["valid"],"reason":"first-pass-failed"}
        # Continue the SAME mjData: no reset, ball position or velocity write.
        prep_start=float(d.time);prep_seconds=float(self.c["preparationSeconds"]);initial=d.qpos[72:75].copy()
        a=self.ready.copy();b=self.ready.copy()
        for off in (15,22):
            sign=1 if off==15 else -1
            # Match the actual calibrated preparation used for the reciprocal task.
            a[off]=self.forward[7];a[off+3]=self.forward[8];a[off+1]=sign*self.forward[9];a[off+4]=sign*self.forward[10]
        target=np.r_[a,b];previous=d.ctrl.copy()
        diag={"peak":np.zeros((2,2)),"endForce":np.zeros((2,2)),"pads":[0,0],"maxExcess":0.,"height":np.full(2,2.),"tilt":np.zeros(2),"valid":True}
        prep_both=prep_any=prep_other=prep_floor=prep_forbidden=0
        def record():
            if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
        for i in range(round(prep_seconds/.002)):
            f=smooth((i+1)*.002/prep_seconds);d.ctrl[:]=previous+(target-previous)*f;mj.mj_step(m,d)
            hs,anat,floor,forbidden,force,pads=self.contacts();self.update_diagnostics(diag,force,pads)
            prep_both+=len(hs[1])==2;prep_any+=len(hs[1])>0;prep_other+=anat[0];prep_floor+=floor;prep_forbidden+=forbidden;record()
        ticks=round(prep_seconds/.002)
        prep_ok=bool(prep_both/ticks>=.70 and prep_any/ticks>=.95 and prep_other==prep_floor==prep_forbidden==0 and diag["valid"])
        result["preparation"]={"seconds":prep_seconds,"startTimeS":prep_start,"endTimeS":float(d.time),
            "bothHolderHandsFraction":prep_both/ticks,"anyHolderHandFraction":prep_any/ticks,
            "otherRobotContactTicks":prep_other,"floorContactTicks":prep_floor,"forbiddenContactTicks":prep_forbidden,
            "startBall":initial.tolist(),"endBall":d.qpos[72:75].tolist(),"passed":prep_ok}
        if not prep_ok:return {**result,"returnAttempted":False,"valid":diag["valid"],"reason":"physical-preparation-failed"}
        start=float(d.time);q=np.asarray(self.c["reverseParameters"],float)
        _,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur=q
        base_sender=target[29:].copy();base_receiver=target[:29].copy()
        swing=base_sender.copy();opened=base_sender.copy();r0=base_receiver.copy();r1=base_receiver.copy()
        for off in (15,22):
            sign=1 if off==15 else -1
            swing[off]=sp;swing[off+3]=se
            opened[off+1]=sign*openroll;opened[off]=-.40;opened[off+3]=1.
            r0[off]=rp;r0[off+3]=re;r0[off+1]=sign*rr;r0[off+4]=sign*rw
            r1[off]=cp;r1[off+3]=ce;r1[off+1]=sign*rr;r1[off+4]=sign*rw
        for pose in (swing,opened,r0,r1):
            if (pose<m.actuator_ctrlrange[:29,0]).any() or (pose>m.actuator_ctrlrange[:29,1]).any():raise ValueError("Original servo bounds")
        first_rec=last_send=stamp=None;release_pos=release_vel=arrival_pos=arrival_vel=None
        dual=peakdual=sender_hold=0;floorcount=othercount=0;ever_send=set();ever_rec=set();freeacc=[];prev_clear=False;prev_vz=float(d.qvel[72]);prev_anat=(False,False);events=[]
        for i in range(round(self.c["returnSeconds"]/.002)):
            t=i*.002;s=smooth((t-.6)/sd);r=smooth((t-1.3)/1.);op=smooth((t-openstart)/opendur)
            send=(base_sender+(swing-base_sender)*s)*(1-r)+base_sender*r
            d.ctrl[29:]=base_sender if negative=="no-return-release" else send*(1-op)+opened*op
            recv=r0 if stamp is None or negative=="fixed-return-receiver" else r0+(r1-r0)*smooth((t-stamp)/cdur)
            d.ctrl[:29]=base_receiver+(recv-base_receiver)*smooth(t/.5)
            mj.mj_step(m,d);hs,anat,floor,forbidden,force,pads=self.contacts();self.update_diagnostics(diag,force,pads)
            pos=d.qpos[72:75].copy();vel=d.qvel[70:73].copy();floorcount+=floor;othercount+=forbidden
            if t<.6:sender_hold+=len(hs[1])==2
            else:
                ever_send.update(hs[1]);ever_rec.update(hs[0])
                if anat[1]:last_send=float(d.time);release_pos=pos.copy();release_vel=vel.copy()
                if anat[0] and first_rec is None:first_rec=float(d.time);arrival_pos=pos.copy();arrival_vel=vel.copy();stamp=t
                clear=not any(anat) and not floor and not forbidden and last_send is not None and first_rec is None
                if prev_clear and clear:freeacc.append(float((vel[2]-prev_vz)/.002))
                prev_clear=clear;dual=dual+1 if len(hs[0])==2 and not anat[1] and first_rec is not None else 0;peakdual=max(peakdual,dual)
                if tuple(anat)!=prev_anat:events.append({"timeS":float(d.time),"anatomicalContacts":anat,"ballPosition":pos.tolist(),"ballVelocity":vel.tolist(),"namedHandCounts":list(map(len,hs))})
            prev_anat=tuple(anat);prev_vz=float(vel[2]);record()
            if not diag["valid"] or min(d.qpos[2],d.qpos[38])<.65 or pos[2]<.14 or abs(pos[1])>.5 or pos[0]<-.4:break
        valid=bool(diag["valid"] and not any(w.number for w in d.warning))
        flight=None if first_rec is None or last_send is None else first_rec-last_send
        travel=None if release_pos is None or arrival_pos is None else float(np.linalg.norm(arrival_pos-release_pos))
        back=None if release_pos is None or arrival_pos is None else float(release_pos[0]-arrival_pos[0])
        acceleration=None if not freeacc else float(np.mean(freeacc));speed=float(np.linalg.norm(d.qvel[70:73]))
        root_speed=[float(np.linalg.norm(d.qvel[35*k:35*k+6])) for k in (0,1)]
        g=self.court.contract["captureGate"]
        success=bool(valid and sender_hold/300>=g["initialDualFraction"] and len(ever_send)==2 and len(ever_rec)==2
            and flight is not None and flight>=g["minimumFreeFlightS"] and travel is not None and travel>=g["minimumAirborneTravelM"]
            and back is not None and back>=.015 and release_vel[0]<-.03 and acceleration is not None and abs(acceleration+9.81)<.05
            and floorcount==othercount==0 and dual*.002>=g["exclusiveDualHoldS"] and speed<=g["maxBallSpeedMps"] and (diag["endForce"][0]>.05).all()
            and min(diag["height"])>=g["minimumRootHeightM"] and max(diag["tilt"])<=g["maximumTiltRad"] and min(diag["pads"])>=g["minimumFootPads"]
            and diag["maxExcess"]<=g["maxActuatorExcessNm"] and max(root_speed)<.1)
        result.update({"returnAttempted":True,"valid":valid,"success":success,"reason":"caught" if success else "return-gate-failed",
            "return":{"startTimeS":start,"endTimeS":float(d.time),"senderBothHoldFraction":sender_hold/300,"senderHands":len(ever_send),"receiverHands":len(ever_rec),
                "lastSenderContactS":last_send,"firstReceiverContactS":first_rec,"freeFlightS":flight,"airborneTravelM":travel,"airborneBackwardTravelM":back,
                "releasePosition":None if release_pos is None else release_pos.tolist(),"releaseVelocity":None if release_vel is None else release_vel.tolist(),
                "arrivalPosition":None if arrival_pos is None else arrival_pos.tolist(),"arrivalVelocity":None if arrival_vel is None else arrival_vel.tolist(),
                "meanFreeFlightAccelerationMps2":acceleration,"exclusiveReceiverDualHoldS":dual*.002,"peakDualHoldS":peakdual*.002,
                "floorContactTicks":floorcount,"forbiddenBallContactTicks":othercount,"peakPalmForcesN":diag["peak"].tolist(),
                "finalReceiverPalmForcesN":diag["endForce"][0].tolist(),"maxActuatorLimitExcessNm":diag["maxExcess"],
                "minRootHeightsM":diag["height"].tolist(),"maxRootTiltsRad":diag["tilt"].tolist(),"finalRootSpeedsMps":root_speed,"finalFootPads":diag["pads"],
                "finalBallPosition":d.qpos[72:75].tolist(),"finalBallSpeedMps":speed,"events":events}})
        return result


def summary(rows):return {"episodes":len(rows),"firstPasses":sum(r["firstPass"]["success"] for r in rows),
    "returnAttempts":sum(r["returnAttempted"] for r in rows),"completeExchanges":sum(r["success"] for r in rows),
    "valid":sum(r["valid"] for r in rows),"ballRespawns":sum(r["ballRespawns"] for r in rows)}


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);p.add_argument("--trace",type=Path)
    p.add_argument("--cases",type=int,default=20,choices=(4,10,20));a=p.parse_args()
    court=ReciprocalCourt();trace=[] if a.trace else None;nominal=court.run(0,trace=trace)
    print("nominal",summary([nominal]),nominal.get("return",{}).get("freeFlightS"),nominal.get("return",{}).get("exclusiveReceiverDualHoldS"),flush=True)
    report={"schemaVersion":1,"kind":"continuous-two-G1-reciprocal-transfer-validation","modelSha256":court.c["modelSha256"],"firstPassPolicySha256":court.c["firstPassPolicySha256"],
        "backend":"native MuJoCo "+mj.__version__,"nominal":nominal,"holdout":{},"negative":{}}
    if a.trace:
        a.trace.parent.mkdir(parents=True,exist_ok=True);a.trace.write_text(json.dumps({"dt":.002,"backend":"native CPU","frames":trace},separators=(",",":"))+"\n")
    for label,start,stress in (("calibrated",7000,False),("stress",8000,True)):
        rows=[court.run(s,stress=stress) for s in range(start,start+a.cases)]
        report["holdout"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True)
    for label in ("no-return-release","fixed-return-receiver"):
        rows=[court.run(s,negative=label) for s in (0,7000,7001,7002)]
        report["negative"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True)
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
