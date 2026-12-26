"""Three physical basketball transfers without mid-episode state resets.

A separately labeled research follow-on to the verified reciprocal practice drill.
No scripted ball path; all movement comes from the same original force-limited
articulations and physical contacts. The strict third gate mirrors the existing
reciprocal gate, including measured free-flight gravity and grounded recovery.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np
from .g1_basketball_reciprocal import ReciprocalCourt,CONTRACT
from .g1_basketball_pass import ROOT,XML,smooth
THIRD=ROOT/"training/humanoid_sports/g1_basketball_triple.json"

class TripleCourt(ReciprocalCourt):
    def __init__(self):
        super().__init__()
        self.third=json.loads(THIRD.read_text())
        if self.third["reciprocalPolicySha256"]!=hashlib.sha256(CONTRACT.read_bytes()).hexdigest():raise ValueError("Exact reciprocal source mismatch")

    def run(self,seed=0,*,stress=False,negative=None,trace=None):
        if negative not in (None,"no-third-release","fixed-third-receiver"):raise ValueError("Unknown negative")
        m,d=self.m,self.d;first=super().run(seed,stress=stress,trace=trace)
        result={"seed":int(seed),"stress":stress,"negative":negative,"reciprocal":first,"success":False,"ballRespawns":0}
        if not first["success"]:return {**result,"thirdAttempted":False,"valid":first["valid"],"reason":"reciprocal-failed"}
        # Continue the SAME mjData: no reset, ball position or velocity write.
        prep_start=float(d.time);prep_seconds=float(self.third["preparationSeconds"]);initial=d.qpos[72:75].copy()
        a=self.ready.copy();b=self.ready.copy()
        for off in (15,22):
            sign=1 if off==15 else -1
            # Match the actual calibrated preparation used for the reciprocal task.
            a[off]=self.forward[7];a[off+3]=self.forward[8];a[off+1]=sign*self.forward[9];a[off+4]=sign*self.forward[10]
        target=np.r_[b,a];previous=d.ctrl.copy()
        diag={"peak":np.zeros((2,2)),"endForce":np.zeros((2,2)),"pads":[0,0],"maxExcess":0.,"height":np.full(2,2.),"tilt":np.zeros(2),"valid":True}
        prep_both=prep_any=prep_other=prep_floor=prep_forbidden=0
        def record():
            if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
        for i in range(round(prep_seconds/.002)):
            f=smooth((i+1)*.002/prep_seconds);d.ctrl[:]=previous+(target-previous)*f;mj.mj_step(m,d)
            hs,anat,floor,forbidden,force,pads=self.contacts();self.update_diagnostics(diag,force,pads)
            prep_both+=len(hs[0])==2;prep_any+=len(hs[0])>0;prep_other+=anat[1];prep_floor+=floor;prep_forbidden+=forbidden;record()
        ticks=round(prep_seconds/.002)
        prep_ok=bool(prep_both/ticks>=.70 and prep_any/ticks>=.95 and prep_other==prep_floor==prep_forbidden==0 and diag["valid"])
        result["preparation"]={"seconds":prep_seconds,"startTimeS":prep_start,"endTimeS":float(d.time),
            "bothHolderHandsFraction":prep_both/ticks,"anyHolderHandFraction":prep_any/ticks,
            "otherRobotContactTicks":prep_other,"floorContactTicks":prep_floor,"forbiddenContactTicks":prep_forbidden,
            "startBall":initial.tolist(),"endBall":d.qpos[72:75].tolist(),"passed":prep_ok}
        if not prep_ok:return {**result,"thirdAttempted":False,"valid":diag["valid"],"reason":"physical-preparation-failed"}
        start=float(d.time);q=np.asarray(self.third["parameters"],float)
        _,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur=q
        base_sender=target[:29].copy();base_receiver=target[29:].copy()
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
        for i in range(round(self.third["seconds"]/.002)):
            t=i*.002;s=smooth((t-.6)/sd);r=smooth((t-1.3)/1.);op=smooth((t-openstart)/opendur)
            send=(base_sender+(swing-base_sender)*s)*(1-r)+base_sender*r
            d.ctrl[:29]=base_sender if negative=="no-third-release" else send*(1-op)+opened*op
            recv=r0 if stamp is None or negative=="fixed-third-receiver" else r0+(r1-r0)*smooth((t-stamp)/cdur)
            d.ctrl[29:]=base_receiver+(recv-base_receiver)*smooth(t/.5)
            mj.mj_step(m,d);hs,anat,floor,forbidden,force,pads=self.contacts();self.update_diagnostics(diag,force,pads)
            pos=d.qpos[72:75].copy();vel=d.qvel[70:73].copy();floorcount+=floor;othercount+=forbidden
            if t<.6:sender_hold+=len(hs[0])==2
            else:
                ever_send.update(hs[0]);ever_rec.update(hs[1])
                if anat[0]:last_send=float(d.time);release_pos=pos.copy();release_vel=vel.copy()
                if anat[1] and first_rec is None:first_rec=float(d.time);arrival_pos=pos.copy();arrival_vel=vel.copy();stamp=t
                clear=not any(anat) and not floor and not forbidden and last_send is not None and first_rec is None
                if prev_clear and clear:freeacc.append(float((vel[2]-prev_vz)/.002))
                prev_clear=clear;dual=dual+1 if len(hs[1])==2 and not anat[0] and first_rec is not None else 0;peakdual=max(peakdual,dual)
                if tuple(anat)!=prev_anat:events.append({"timeS":float(d.time),"anatomicalContacts":anat,"ballPosition":pos.tolist(),"ballVelocity":vel.tolist(),"namedHandCounts":list(map(len,hs))})
            prev_anat=tuple(anat);prev_vz=float(vel[2]);record()
            if not diag["valid"] or min(d.qpos[2],d.qpos[38])<.65 or pos[2]<.14 or abs(pos[1])>.5 or pos[0]>1.4:break
        valid=bool(diag["valid"] and not any(w.number for w in d.warning))
        flight=None if first_rec is None or last_send is None else first_rec-last_send
        travel=None if release_pos is None or arrival_pos is None else float(np.linalg.norm(arrival_pos-release_pos))
        forward=None if release_pos is None or arrival_pos is None else float(arrival_pos[0]-release_pos[0])
        acceleration=None if not freeacc else float(np.mean(freeacc));speed=float(np.linalg.norm(d.qvel[70:73]))
        root_speed=[float(np.linalg.norm(d.qvel[35*k:35*k+6])) for k in (0,1)]
        g=self.court.contract["captureGate"]
        success=bool(valid and sender_hold/300>=g["initialDualFraction"] and len(ever_send)==2 and len(ever_rec)==2
            and flight is not None and flight>=g["minimumFreeFlightS"] and travel is not None and travel>=g["minimumAirborneTravelM"]
            and forward is not None and forward>=.015 and release_vel[0]>.03 and acceleration is not None and abs(acceleration+9.81)<.05
            and floorcount==othercount==0 and dual*.002>=g["exclusiveDualHoldS"] and speed<=g["maxBallSpeedMps"] and (diag["endForce"][1]>.05).all()
            and min(diag["height"])>=g["minimumRootHeightM"] and max(diag["tilt"])<=g["maximumTiltRad"] and min(diag["pads"])>=g["minimumFootPads"]
            and diag["maxExcess"]<=g["maxActuatorExcessNm"] and max(root_speed)<.1)
        result.update({"thirdAttempted":True,"valid":valid,"success":success,"reason":"caught" if success else "third-gate-failed",
            "third":{"startTimeS":start,"endTimeS":float(d.time),"senderBothHoldFraction":sender_hold/300,"senderHands":len(ever_send),"receiverHands":len(ever_rec),
                "lastSenderContactS":last_send,"firstReceiverContactS":first_rec,"freeFlightS":flight,"airborneTravelM":travel,"airborneForwardTravelM":forward,
                "releasePosition":None if release_pos is None else release_pos.tolist(),"releaseVelocity":None if release_vel is None else release_vel.tolist(),
                "arrivalPosition":None if arrival_pos is None else arrival_pos.tolist(),"arrivalVelocity":None if arrival_vel is None else arrival_vel.tolist(),
                "meanFreeFlightAccelerationMps2":acceleration,"exclusiveReceiverDualHoldS":dual*.002,"peakDualHoldS":peakdual*.002,
                "floorContactTicks":floorcount,"forbiddenBallContactTicks":othercount,"peakPalmForcesN":diag["peak"].tolist(),
                "finalReceiverPalmForcesN":diag["endForce"][1].tolist(),"maxActuatorLimitExcessNm":diag["maxExcess"],
                "minRootHeightsM":diag["height"].tolist(),"maxRootTiltsRad":diag["tilt"].tolist(),"finalRootSpeedsMps":root_speed,"finalFootPads":diag["pads"],
                "finalBallPosition":d.qpos[72:75].tolist(),"finalBallSpeedMps":speed,"events":events}})
        return result


def summary(rows):
    return {"episodes":len(rows),"reciprocalPasses":sum(r["reciprocal"]["success"] for r in rows),"thirdAttempts":sum(r["thirdAttempted"] for r in rows),"tripleExchanges":sum(r["success"] for r in rows),"valid":sum(r["valid"] for r in rows),"ballRespawns":sum(r["ballRespawns"] for r in rows)}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);p.add_argument("--cases",type=int,default=20,choices=(4,10,20));p.add_argument("--nominal-only",action="store_true");a=p.parse_args()
    court=TripleCourt();nominal=court.run(0);print("nominal",summary([nominal]),nominal.get("third",{}).get("freeFlightS"),flush=True)
    report={"schemaVersion":1,"kind":"continuous-three-transfer-two-G1-native","backend":"native MuJoCo "+mj.__version__,"modelSha256":hashlib.sha256(XML.read_bytes()).hexdigest(),"policySha256":hashlib.sha256(THIRD.read_bytes()).hexdigest(),"nominal":nominal,"holdout":{},"negative":{}}
    if not a.nominal_only:
        for label,start,stress in (("calibrated",9000,False),("stress",10000,True)):
            rows=[]
            for s in range(start,start+a.cases):
                rows.append(court.run(s,stress=stress));print(label,s,"triple",rows[-1]["success"],flush=True)
            report["holdout"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True)
            a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
        for label in ("no-third-release","fixed-third-receiver"):
            rows=[court.run(s,negative=label) for s in (0,9000,9001,9002)]
            report["negative"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True)
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
