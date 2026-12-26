"""Real close-range two-player G1 airborne basketball transfer and capture.

Two original free-base 29-actuator humanoids, actual palms/wrists, one free
regulation ball and physical gravity. Initial states are explicit scenario
resets only; no ball teleport, weld or hidden support after initiation.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np

ROOT=Path(__file__).resolve().parents[2]
XML=ROOT/"public/arena/g1-basketball-pass.xml"
POLICY=XML.with_suffix(".json")


def smooth(t):t=float(np.clip(t,0.,1.));return t*t*(3.-2.*t)


class PassCourt:
    def __init__(self,contract=None):
        self.contract=contract or json.loads(POLICY.read_text());c=self.contract
        if c["modelSha256"]!=hashlib.sha256(XML.read_bytes()).hexdigest():raise ValueError("Paired court hash mismatch")
        self.m=mj.MjModel.from_xml_path(str(XML));self.d=mj.MjData(self.m)
        m=self.m
        if (m.nq,m.nv,m.nu,m.neq)!=(79,76,58,0):raise ValueError("Two unconstrained G1s and one free ball required")
        self.ball=m.geom("sports_ball").id;self.floor=m.geom("floor").id
        if not np.allclose(m.opt.gravity,[0,0,-9.81]) or m.opt.timestep!=.002 or not math.isclose(m.geom_size[self.ball,0],.12) or not math.isclose(m.body_mass[m.body("sports_ball").id],.62):
            raise ValueError("Wrong regulation ball/physics")
        self.sender_hands=[m.geom(s+"_rubber_hand_contact").id for s in ("left","right")]
        self.receiver_hands=[m.geom("receiver_"+s+"_rubber_hand_contact").id for s in ("left","right")]
        self.anatomy=[{i for i in range(m.ngeom) if m.body(int(m.geom_bodyid[i])).name in names} for names in
            (("left_wrist_yaw_link","right_wrist_yaw_link"),("receiver_left_wrist_yaw_link","receiver_right_wrist_yaw_link"))]
        self.pads=[{m.geom(prefix+f"{s}_contact_{i}").id for s in ("left","right") for i in range(4)}
                   for prefix in ("","receiver_")]

    def run(self,seed=0,*,stress=False,negative=None,trace=None,continuation=False):
        if negative not in (None,"no-release","fixed-ready-receiver","fixed-prepared-receiver"):
            raise ValueError("Unknown negative control")
        m,d=self.m,self.d;c=self.contract;g=c["captureGate"]
        p=np.asarray(c["controller"]["parameters"],float)
        if p.shape!=(14,) or not np.isfinite(p).all():raise ValueError("Invalid transfer policy")
        spacing,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur=p
        # No seed-dependent controller tuning: explicit randomized scenario
        # reset and bounded timing uncertainty, independent from calibration.
        rng=np.random.default_rng(seed)
        ball_jitter=np.zeros(3) if seed==0 else rng.uniform(-.005 if stress else -.002,.005 if stress else .002,3)
        spacing_jitter=0. if seed==0 else float(rng.uniform(-.012 if stress else -.003,.012 if stress else .003))
        timing=np.zeros(2) if seed==0 else rng.uniform(-.015 if stress else -.005,.015 if stress else .005,2)
        sd+=timing[0];openstart+=timing[1]
        initial=c["sourceCradle"]["initial"]
        q1=np.asarray(initial["robotQpos"]);v1=np.asarray(initial["robotQvel"]);ctrl=np.asarray(initial["ctrl"])
        bq=np.asarray(initial["ballQpos"]).copy();bq[:3]+=ball_jitter
        bvel=np.asarray(initial["ballQvel"])
        # Mirror the same real physically settled robot pose for the receiver.
        q2=q1.copy();q2[:2]=[spacing+spacing_jitter-q1[0],-q1[1]]
        w,x,y,z=q1[3:7];q2[3:7]=[-z,-y,x,w]
        v2=v1.copy();v2[:2]*=-1
        if continuation:
            # Continue the same live world after a physically measured
            # prerequisite. The state is observed, never reset or edited.
            if d.time<=0 or not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all():
                raise ValueError("A finite live preceding phase is required")
            ctrl=d.ctrl[:29].copy();receiver_ctrl=d.ctrl[29:].copy()
        else:
            mj.mj_resetData(m,d)
            d.qpos[:]=np.r_[q1,q2,bq];d.qvel[:]=np.r_[v1,v2,bvel];d.ctrl[:]=np.r_[ctrl,ctrl];mj.mj_forward(m,d)
            receiver_ctrl=ctrl.copy()
        phase_start=float(d.time)
        reset={"qpos":d.qpos.tolist(),"qvel":d.qvel.tolist(),"ctrl":d.ctrl.tolist()}
        target=ctrl.copy();opened=ctrl.copy();r0=receiver_ctrl.copy();r1=receiver_ctrl.copy()
        for off in (15,22):
            sign=1 if off==15 else -1
            target[off]=sp;target[off+3]=se
            opened[off+1]=sign*openroll;opened[off]=-.40;opened[off+3]=1.
            r0[off]=rp;r0[off+3]=re;r0[off+1]=sign*rr;r0[off+4]=sign*rw
            r1[off]=cp;r1[off+3]=ce;r1[off+1]=sign*rr;r1[off+4]=sign*rw
        if negative=="fixed-ready-receiver":r0=receiver_ctrl.copy()
        for q in (ctrl,receiver_ctrl,target,opened,r0,r1):
            if (q<m.actuator_ctrlrange[:29,0]).any() or (q>m.actuator_ctrlrange[:29,1]).any():
                raise ValueError("Original G1 actuator bounds exceeded")
        receiver_stamp=None;first_receiver=None;last_sender=None
        s_release_pos=None;s_release_vel=None;r_in_pos=None;r_in_vel=None
        hold_steps=0;sender_hold_steps=0;dual_hold=0;max_dual=0;exclusive_anatomical_ticks=0
        peak_hands=np.zeros((2,2));end_receiver_forces=np.zeros(2)
        minheight=np.full(2,2.);maxtilt=np.zeros(2);maxexcess=0.
        floor_steps=forbidden_steps=0;ever_sender=set();ever_receiver=set();lastpads=[set(),set()]
        free_acc=[];prev_clear=False;prev_vz=float(d.qvel[72]);events=[];prev_anat=(False,False);valid=True
        if trace is not None:trace.append({"time":phase_start,"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
        for i in range(round(c["timeoutSeconds"]/.002)):
            t=i*.002
            s=smooth((t-.6)/sd);ret=smooth((t-1.3)/1.)
            pre=(ctrl+(target-ctrl)*s)*(1-ret)+ctrl*ret
            op=smooth((t-openstart)/opendur)
            d.ctrl[:29]=ctrl if negative=="no-release" else pre*(1-op)+opened*op
            recv=r0 if receiver_stamp is None or negative in ("fixed-ready-receiver","fixed-prepared-receiver") else r0+(r1-r0)*smooth((t-receiver_stamp)/cdur)
            d.ctrl[29:]=receiver_ctrl+(recv-receiver_ctrl)*smooth(t/.5)
            mj.mj_step(m,d)
            if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or not np.isfinite(d.actuator_force).all():
                valid=False;break
            pos=d.qpos[72:75].copy();vel=d.qvel[70:73].copy()
            contacts=[set(),set()];anat=[False,False];floor=False;forbidden=False;hand_force=np.zeros((2,2));lastpads=[set(),set()]
            for idx,ct in enumerate(d.contact[:d.ncon]):
                if ct.dist>0:continue
                pair={ct.geom1,ct.geom2}
                for k in (0,1):
                    if self.floor in pair:lastpads[k].update(pair&self.pads[k])
                if self.ball not in pair:continue
                other=ct.geom2 if ct.geom1==self.ball else ct.geom1
                if other==self.floor:floor=True
                elif other in self.anatomy[0] or other in self.anatomy[1]:
                    k=0 if other in self.anatomy[0] else 1;anat[k]=True
                    hs=self.sender_hands if k==0 else self.receiver_hands
                    if other in hs:
                        h=hs.index(other);contacts[k].add(h)
                        force=np.zeros(6);mj.mj_contactForce(m,d,idx,force)
                        hand_force[k,h]=max(hand_force[k,h],float(force[0]))
                else:forbidden=True
            peak_hands=np.maximum(peak_hands,hand_force);end_receiver_forces=hand_force[1]
            floor_steps+=int(floor);forbidden_steps+=int(forbidden)
            if t<.6:hold_steps+=1;sender_hold_steps+=len(contacts[0])==2
            else:
                ever_sender.update(contacts[0]);ever_receiver.update(contacts[1])
                if anat[0]:
                    last_sender=float(d.time);s_release_pos=pos.copy();s_release_vel=vel.copy()
                if anat[1] and first_receiver is None:
                    first_receiver=float(d.time);r_in_pos=pos.copy();r_in_vel=vel.copy();receiver_stamp=t
                clear=not any(anat) and not floor and not forbidden and last_sender is not None and first_receiver is None
                if prev_clear and clear:free_acc.append(float((vel[2]-prev_vz)/.002))
                prev_clear=clear
                exclusive_anatomical_ticks+=int(anat[1] and not anat[0])
                dual=not anat[0] and len(contacts[1])==2 and first_receiver is not None
                dual_hold=dual_hold+1 if dual else 0;max_dual=max(max_dual,dual_hold)
                if tuple(anat)!=prev_anat:
                    events.append({"time":float(d.time),"senderAnatomicalContact":anat[0],"receiverAnatomicalContact":anat[1],
                        "position":pos.tolist(),"velocity":vel.tolist(),"namedHandContactCounts":[len(contacts[0]),len(contacts[1])]})
            prev_anat=tuple(anat);prev_vz=float(vel[2])
            for k in (0,1):
                ro=d.qpos[36*k:36*k+7];minheight[k]=min(minheight[k],float(ro[2]))
                maxtilt[k]=max(maxtilt[k],math.acos(float(np.clip(1-2*(ro[4]**2+ro[5]**2),-1,1))))
            maxexcess=max(maxexcess,float(np.max(np.maximum(d.actuator_force-m.actuator_forcerange[:,1],m.actuator_forcerange[:,0]-d.actuator_force))))
            if trace is not None:trace.append({"time":float(d.time),"qpos":d.qpos.tolist(),"ctrl":d.ctrl.tolist()})
            if min(d.qpos[2],d.qpos[38])<.65 or pos[2]<.14 or abs(pos[1])>.5 or pos[0]>spacing+.4:break
        valid=bool(valid and not any(w.number for w in d.warning))
        gap=None if first_receiver is None or last_sender is None else first_receiver-last_sender
        travel=None if s_release_pos is None or r_in_pos is None else float(np.linalg.norm(r_in_pos-s_release_pos))
        horizontal=None if s_release_pos is None or r_in_pos is None else float(r_in_pos[0]-s_release_pos[0])
        hold=dual_hold*.002;speed=float(np.linalg.norm(d.qvel[70:73]))
        root_speeds=[float(np.linalg.norm(d.qvel[35*k:35*k+6])) for k in (0,1)]
        finalpads=[len(s) for s in lastpads]
        success=bool(valid and sender_hold_steps/max(hold_steps,1)>=g["initialDualFraction"] and len(ever_sender)==2 and len(ever_receiver)==2
            and gap is not None and gap>=g["minimumFreeFlightS"] and travel is not None and travel>=g["minimumAirborneTravelM"]
            and horizontal is not None and horizontal>=.015 and s_release_vel[0]>.03 and floor_steps==0 and forbidden_steps==0
            and len(free_acc)>0 and abs(float(np.mean(free_acc))+9.81)<.05
            and hold>=g["exclusiveDualHoldS"] and speed<=g["maxBallSpeedMps"] and (end_receiver_forces>.05).all()
            and min(minheight)>=g["minimumRootHeightM"] and max(maxtilt)<=g["maximumTiltRad"] and min(finalpads)>=g["minimumFootPads"]
            and maxexcess<=g["maxActuatorExcessNm"] and max(root_speeds)<.1)
        return {**({"continuedFromActualState":True,"phaseStartS":phase_start,"phaseElapsedS":float(d.time)-phase_start} if continuation else {}),"seed":int(seed),"stress":stress,"negative":negative,"valid":valid,"success":success,"ballRespawns":0,
            "reset":reset,"ballJitterM":ball_jitter.tolist(),"receiverSpacingJitterM":spacing_jitter,"senderTimingJitterS":timing.tolist(),
            "senderDualHoldFraction":sender_hold_steps/max(hold_steps,1),"senderHands":len(ever_sender),"receiverHands":len(ever_receiver),
            "lastSenderContactS":last_sender,"firstReceiverContactS":first_receiver,"freeFlightS":gap,
            "releasePosition":None if s_release_pos is None else s_release_pos.tolist(),"releaseVelocity":None if s_release_vel is None else s_release_vel.tolist(),
            "receiverArrivalPosition":None if r_in_pos is None else r_in_pos.tolist(),"receiverArrivalVelocity":None if r_in_vel is None else r_in_vel.tolist(),
            "airborneTravelM":travel,"airborneForwardTravelM":horizontal,
            "meanFreeFlightAccelerationMps2":None if not free_acc else float(np.mean(free_acc)),
            "exclusiveReceiverDualHoldS":hold,"peakExclusiveDualHoldS":max_dual*.002,"exclusiveReceiverAnatomicalS":exclusive_anatomical_ticks*.002,"finalReceiverPalmNormalForcesN":end_receiver_forces.tolist(),
            "peakPalmNormalForcesN":peak_hands.tolist(),"maxActuatorLimitExcessNm":maxexcess,
            "floorContactTicks":floor_steps,"forbiddenBallContactTicks":forbidden_steps,
            "minRootHeightsM":minheight.tolist(),"maxRootTiltsRad":maxtilt.tolist(),"finalRootSpeedsMps":root_speeds,"finalFootPads":finalpads,
            "finalBallPosition":d.qpos[72:75].tolist(),"finalBallSpeedMps":speed,"elapsedSeconds":float(d.time),"events":events}


def summary(rows):return {"episodes":len(rows),"successes":sum(r["success"] for r in rows),"valid":sum(r["valid"] for r in rows),
    "falls":sum(min(r["minRootHeightsM"])<.65 for r in rows),"ballRespawns":sum(r["ballRespawns"] for r in rows)}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--trace",type=Path);p.add_argument("--cases",type=int,default=20,choices=(4,10,20))
    args=p.parse_args();court=PassCourt();trace=[] if args.trace else None
    nominal=court.run(0,trace=trace)
    report={"schemaVersion":1,"kind":"two-player-regulation-ball-transfer-validation","modelSha256":court.contract["modelSha256"],
        "mujocoVersion":mj.__version__,"backend":"native CPU","calibratedNominal":nominal,"holdout":{},"negative":{}}
    print("nominal",{k:v for k,v in nominal.items() if k not in ("reset","events")},flush=True)
    if args.trace:
        args.trace.parent.mkdir(parents=True,exist_ok=True)
        args.trace.write_text(json.dumps({"dt":.002,"seed":0,"backend":"native CPU","frames":trace},separators=(",",":"))+"\n")
    for label,start,stress in (("calibrated",4000,False),("stress",5000,True)):
        rows=[court.run(seed,stress=stress) for seed in range(start,start+args.cases)]
        report["holdout"][label]={"summary":summary(rows),"episodes":rows};print(label,summary(rows),flush=True)
    for label in ("no-release","fixed-ready-receiver","fixed-prepared-receiver"):
        rows=[court.run(seed,negative=label) for seed in (0,4000,4001,4002)]
        report["negative"][label]={"summary":summary(rows),"episodes":rows};print("negative",label,summary(rows),flush=True)
    args.out.parent.mkdir(parents=True,exist_ok=True);args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")

if __name__=="__main__":main()
