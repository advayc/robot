"""Continuous actual G1 carry step followed by physical two-player basketball pass.

Use the identical regulated single-ball model duplicated into the established
two-free-base G1 court. Both genuine hand-contact hold and true forward step
must pass unchanged carry gates before the same mjData takes a physical
airborne transfer. Only servo targets are written after explicit initial reset.
This is close possession practice, not legal walking dribble or a full game.
"""
from __future__ import annotations
import argparse,hashlib,json,math
from pathlib import Path
import mujoco as mj
import numpy as np
from .g1_basketball_pass import ROOT,XML,PassCourt,POLICY
from .g1_basketball_reciprocal import ReciprocalCourt
CARRY=ROOT/"public/arena/g1-basketball-carry.json"
SINGLE=ROOT/"public/arena/g1-basketball-dribble.xml"

class CarryPassCourt(ReciprocalCourt):
    def __init__(self,spacing_offset=.03696352992941471,settle_seconds=0.):
        super().__init__();c=self.court;self.plan=json.loads(CARRY.read_text());m=self.m
        if self.plan["modelSha256"]!=hashlib.sha256(SINGLE.read_bytes()).hexdigest() or self.plan["physicsDt"]!=m.opt.timestep or self.plan["ballRadiusM"]!=.12 or self.plan["ballMassKg"]!=.62:raise ValueError("Carry/paired source mismatch")
        self.feet=[m.body(s+"_ankle_roll_link").id for s in ("left","right")]
        self.wrists=[m.body(s+"_wrist_yaw_link").id for s in ("left","right")]
        self.foot_pads=[{m.geom(s+"_contact_"+str(i)).id for i in range(4)} for s in ("left","right")]
        self.spacing_offset=float(spacing_offset)
        if abs(self.spacing_offset)>.10:raise ValueError("Bounded physical receiver spacing offset")
        if settle_seconds not in (0.,.6):raise ValueError("Only predeclared .6-second physical acquisition")
        self.settle_seconds=settle_seconds
    def run(self,seed=0,*,stress=False,negative=None,trace=None,carry_only=False):
        if negative not in (None,"no-release","fixed-prepared-receiver","no-step"):raise ValueError("Unknown continuation negative")
        c,m,d=self.court,self.m,self.d;plan=self.plan;initial=c.contract["sourceCradle"]["initial"]
        rng=np.random.default_rng(seed)
        jitter=np.zeros(3) if seed==0 else rng.uniform(-.005 if stress else -.002,.005 if stress else .002,3)
        spacing_jitter=0. if seed==0 else float(rng.uniform(-.012 if stress else -.003,.012 if stress else .003))
        timing=np.zeros(2) if seed==0 else rng.uniform(-.015 if stress else -.005,.015 if stress else .005,2)
        spacing=float(c.contract["controller"]["parameters"][0])+self.spacing_offset+spacing_jitter
        q=np.asarray(plan["initialQpos"]);v=np.asarray(plan["initialQvel"]);a=np.asarray(plan["initialCtrl"])
        q2=np.asarray(initial["robotQpos"]).copy();v2=np.asarray(initial["robotQvel"]).copy();ctrl2=np.asarray(initial["ctrl"])
        q2[:2]=[spacing-q2[0],-q2[1]];w,x,y,z=q2[3:7];q2[3:7]=[-z,-y,x,w];v2[:2]*=-1
        b=q[36:].copy();b[:3]+=jitter
        # Sole explicit state initialization. The carry and transfer below
        # continue the same physically evolving free bodies.
        mj.mj_resetData(m,d);d.qpos[:]=np.r_[q[:36],q2,b];d.qvel[:]=np.r_[v[:35],v2,v[35:]];d.ctrl[:]=np.r_[a,ctrl2];mj.mj_forward(m,d)
        reset={"qpos":d.qpos.tolist(),"qvel":d.qvel.tolist(),"ctrl":d.ctrl.tolist()}
        settle=None
        if self.settle_seconds:
            # The jittered ball may initially have one or zero touching palms.
            # Allow it to physically settle under gravity and the original
            # unchanged cradle servo targets; no reposition or velocity write.
            hs,anat,floor,other,force,pads=self.contacts()
            valid=True;qualified=0;window=100;steps=round(self.settle_seconds/.002)
            floorcount=forbidden=receiverContact=0;peak_tilt=0.;min_height=2.;max_excess=0.;setup_reason="completed"
            if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
            for i in range(steps):
                d.ctrl[:29]=a;d.ctrl[29:]=ctrl2;mj.mj_step(m,d)
                hs,anat,floor,other,force,pads=self.contacts()
                floorcount+=floor;forbidden+=other;receiverContact+=anat[1]
                min_height=min(min_height,d.qpos[2],d.qpos[38])
                for k in (0,1):
                    qroot=d.qpos[36*k:36*k+7];peak_tilt=max(peak_tilt,math.acos(float(np.clip(1-2*(qroot[4]**2+qroot[5]**2),-1,1))))
                max_excess=max(max_excess,float(np.max(np.maximum(d.actuator_force-m.actuator_forcerange[:,1],m.actuator_forcerange[:,0]-d.actuator_force))))
                valid=bool(valid and np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and np.isfinite(d.actuator_force).all())
                if i>=steps-window:
                    qualified+=int(len(hs[0])==2 and (force[0]>.05).all() and len(pads[0])==len(pads[1])==8)
                if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
                if not valid or floorcount or forbidden or receiverContact or min_height<=plan["limits"]["minPelvisM"] or peak_tilt>=plan["limits"]["maxTiltRad"] or max_excess>1e-6 or not pads[0] or not pads[1]:
                    setup_reason="physical-acquisition-envelope";break
            valid=bool(valid and not any(w.number for w in d.warning))
            ball_speed=float(np.linalg.norm(d.qvel[70:73]));root_speeds=[float(np.linalg.norm(d.qvel[35*k:35*k+6])) for k in (0,1)]
            settled=bool(valid and setup_reason=="completed" and qualified/window>=.99 and len(hs[0])==2 and min(map(len,pads))==8 and (force[0]>.05).all() and ball_speed<.02 and max(root_speeds)<.02)
            settle={"success":settled,"reason":setup_reason if settled else setup_reason+"-or-final-grip","actualSeconds":float(d.time),"bilateralLoadedGroundedFractionLast200ms":qualified/window,
                    "finalPalmForcesN":force[0].tolist(),"finalPads":list(map(len,pads)),"finalBallSpeedMps":ball_speed,"finalRootSpeedsMps":root_speeds,
                    "floorTicks":floorcount,"forbiddenTicks":forbidden,"receiverContactTicks":receiverContact,"maxActuatorExcessNm":max_excess,"minRootHeightM":float(min_height),"maxRootTiltRad":peak_tilt}
            if not settled:return {"seed":int(seed),"stress":stress,"negative":negative,"success":False,"valid":valid,"ballRespawns":0,"reset":reset,"senderTimingJitterS":timing.tolist(),"settle":settle,"carry":{"success":False,"reason":"physical-acquisition-gate"},"passAttempted":False}
        root_start=d.qpos[:3].copy();ball_start=d.qpos[72:75].copy();feet_start=d.xpos[self.feet].copy();relative=lambda:d.qpos[72:75]-np.mean(d.xpos[self.wrists],axis=0)
        rel_start=relative().copy();prev=a.copy();ticks=both=anyhold=gap=lift_streak=longest=0
        maxdrift=maxlift=maxslip=0.;floorcount=forbidden=receiverContact=0;peak_force_fraction=0.;diag={"peak":np.zeros((2,2)),"endForce":np.zeros((2,2)),"pads":[0,0],"maxExcess":0.,"height":np.full(2,2.),"tilt":np.zeros(2),"valid":True}
        reason="completed";limits=plan["limits"];hs,anat,floor,other,force,pads=self.contacts()
        if trace is not None and not self.settle_seconds:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
        if len(hs[0])!=2 or len(pads[0])!=8 or len(pads[1])!=8 or floor or other or anat[1]:
            return {"seed":seed,"stress":stress,"negative":negative,"success":False,"valid":True,"ballRespawns":0,"reset":reset,"senderTimingJitterS":timing.tolist(),**({"settle":settle} if settle else {}),"carry":{"success":False,"reason":"initial-physical-cradle-gate"},"passAttempted":False}
        for stage in plan["stages"]:
            target=a.copy() if negative=="no-step" else np.asarray(stage["target"])
            if (target<m.actuator_ctrlrange[:29,0]).any() or (target>m.actuator_ctrlrange[:29,1]).any():raise ValueError("Original carry bounds")
            for i in range(stage["ticks"]):
                t=(i+1)/stage["ticks"];f=6*t**5-15*t**4+10*t**3
                d.ctrl[:29]=prev+(target-prev)*f;d.ctrl[29:]=ctrl2;mj.mj_step(m,d);ticks+=1
                hs,anat,floor,other,force,pads=self.contacts();self.update_diagnostics(diag,force,pads)
                both+=len(hs[0])==2;anyhold+=len(hs[0])>0;gap=gap+1 if not hs[0] else 0
                floorcount+=floor;forbidden+=other;receiverContact+=anat[1]
                maxdrift=max(maxdrift,float(np.linalg.norm(relative()-rel_start)))
                peak_force_fraction=max(peak_force_fraction,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
                if stage["stage"].startswith("swing"):
                    stance=pads[0]&self.foot_pads[0];swing=pads[0]&self.foot_pads[1]
                    clear=min(d.geom_xpos[g,2]-m.geom_size[g,0] for g in self.foot_pads[1]);maxlift=max(maxlift,float(clear))
                    maxslip=max(maxslip,float(np.linalg.norm(d.xpos[self.feet[0],:2]-feet_start[0,:2])))
                    lift_streak=lift_streak+1 if stance and not swing and clear>.004 else 0;longest=max(longest,lift_streak)
                    if not stance or maxslip>=limits["maxStanceSlipDuringSwingM"]:reason="stance-support-gate"
                if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
                if not diag["valid"] or floorcount or forbidden or receiverContact or maxdrift>=limits["maxBallRelativeHandDriftM"] or gap>3 or min(d.qpos[2],d.qpos[38])<=limits["minPelvisM"] or max(diag["tilt"])>=limits["maxTiltRad"] or peak_force_fraction>1.000001 or not pads[0] or not pads[1]:reason="physical-possession-envelope"
                if reason!="completed":break
            if reason!="completed":break
            prev=target
        valid=bool(diag["valid"] and not any(w.number for w in d.warning))
        ball_advance=float(d.qpos[72]-ball_start[0]);root_advance=float(d.qpos[0]-root_start[0]);foot_advance=float(d.xpos[self.feet[1],0]-feet_start[1,0]);root_speed=float(np.linalg.norm(d.qvel[:3]))
        carry_ok=bool(valid and reason=="completed" and ticks==6300 and min(diag["pads"])==8 and len(hs[0])==2 and ball_advance>limits["minBallAdvanceM"] and root_advance>limits["minRootAdvanceM"] and foot_advance>limits["minFootAdvanceM"] and maxlift>limits["minSwingClearanceM"] and longest*.002>limits["minSupportedSwingS"] and both/ticks>=limits["minBothHandFraction"] and anyhold==ticks and root_speed<limits["maxFinalRootSpeedMps"])
        result={"seed":int(seed),"stress":stress,"negative":negative,"valid":valid,"success":False,"ballRespawns":0,"reset":reset,"senderTimingJitterS":timing.tolist(),"spacingOffsetM":self.spacing_offset,**({"settle":settle} if settle else {}),"passAttempted":carry_ok,
                "carry":{"success":carry_ok,"reason":reason if carry_ok else reason+"-or-final-gate","ticks":ticks,"ballAdvanceM":ball_advance,"rootAdvanceM":root_advance,"swingFootAdvanceM":foot_advance,
                         "maxSwingClearanceM":maxlift,"supportedSwingS":longest*.002,"maxStanceSlipM":maxslip,"maxBallRelativeDriftM":maxdrift,"bothHandsFraction":both/max(ticks,1),
                         "anyHandFraction":anyhold/max(ticks,1),"floorTicks":floorcount,"forbiddenTicks":forbidden,"receiverContactTicks":receiverContact,"maxRootTiltRad":diag["tilt"].tolist(),
                         "minRootHeightM":diag["height"].tolist(),"maxActuatorExcessNm":diag["maxExcess"],"finalPads":diag["pads"],"finalRootSpeedMps":root_speed,"elapsedSeconds":float(d.time)}}
        if not carry_ok:return result
        if carry_only:return {**result,"success":True,"passAttempted":False,"carryOnly":True}
        # Same model and same d: no state assignment here.
        transferred=c.run(seed,stress=stress,negative=negative,trace=trace,continuation=True)
        return {**result,"success":transferred["success"],"valid":transferred["valid"],"transfer":transferred}

def summary(rows):
    return {"episodes":len(rows),"carrySuccesses":sum(r["carry"]["success"] for r in rows),"passAttempts":sum(r["passAttempted"] for r in rows),
            "completeCarryPasses":sum(r["success"] for r in rows),"valid":sum(r["valid"] for r in rows),"ballRespawns":sum(r["ballRespawns"] for r in rows)}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);p.add_argument("--spacing-offset",type=float,default=.03696352992941471);p.add_argument("--nominal-only",action="store_true");p.add_argument("--cases",type=int,choices=(4,12,20),default=20);p.add_argument("--settle-seconds",type=float,choices=(0.,.6),default=0.);p.add_argument("--matched-acquired-baseline",action="store_true");a=p.parse_args()
    if a.matched_acquired_baseline and a.settle_seconds:raise ValueError("Matched immediate-gate baseline requires no acquisition")
    court=CarryPassCourt(a.spacing_offset,a.settle_seconds);r=court.run(0);print("nominal",summary([r]),r["carry"],"pass",r.get("transfer",{}).get("success"),flush=True)
    report={"schemaVersion":1,"kind":"continuous-two-G1-physical-carry-then-pass","backend":"native MuJoCo "+mj.__version__,"modelSha256":hashlib.sha256(XML.read_bytes()).hexdigest(),"carryPolicySha256":hashlib.sha256(CARRY.read_bytes()).hexdigest(),"passPolicySha256":hashlib.sha256(POLICY.read_bytes()).hexdigest(),
            "spacingOffsetM":court.spacing_offset,"settleSeconds":court.settle_seconds,"matchedAcquiredBaseline":a.matched_acquired_baseline,"nominal":r,"holdout":{},"negative":{}}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    def save():a.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
    save()
    if not a.nominal_only:
        for label,start,stress in (("calibrated",2100 if a.settle_seconds or a.matched_acquired_baseline else 1900,False),("stress",2200 if a.settle_seconds or a.matched_acquired_baseline else 2000,True)):
            rows=[]
            for seed in range(start,start+a.cases):
                rows.append(court.run(seed,stress=stress));print(label,seed,"carry",rows[-1]["carry"]["success"],"pass",rows[-1]["success"],flush=True)
            report["holdout"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True);save()
        for label in (() if a.matched_acquired_baseline else ("no-release","fixed-prepared-receiver","no-step")):
            rows=[court.run(seed,negative=label) for seed in ((0,2100,2101,2102) if a.settle_seconds else (0,1900,1901,1902))]
            report["negative"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True);save()
