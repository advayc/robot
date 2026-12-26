"""Own regulation-ball G1 station-keeping dribble curriculum, native physics.

A physical incoming-ball reset feeds a single ball upward once. The original
force-limited G1 servos, real hand mesh, gravity and floor contact are untouched.
This is a narrow single-hand drill, not legal running dribble or a full game.
CEM tunes actual feedback controller parameters across independent starts;
reward and measurement never count contact chatter or dead-ball floor chatter.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np

ROOT=Path(__file__).resolve().parents[2];XML=ROOT/"public/arena/g1-basketball-dribble.xml"
ARM=np.arange(22,29)
HIGH=np.array([-.11429633761971009,-.3941821799653025,-1.7211531552028536,1.9268812684444363,
               1.739029872699052,1.4694484421608605,-.3515485012456972])
LOW=np.array([-.2973291009942253,-.056945631513801866,-1.717460786968989,1.3971753181299253,
              1.9556519144931126,.4502123498394991,-.19783675057336805])
# Actual IK calibrated palm poses and nominal feed location; feed is FIXED across
# all train/evaluation controllers. Only physical episode reset varies by seed.
FEED=np.array([.050023036865128476,-.059468913747017446])
CALIBRATED=np.array([.22,.1392611200339531,.12991322867976962,.057875451370904996,1.,-.2696065635703414,0.,0.])
LOWER=np.array([0.,.035,.06,0.,0.,-.4,-.06,-.06])
UPPER=np.array([.30,.22,.30,.18,1.6,.3,.06,.06])
TRAIN_SEEDS=(300,301,302,303)
HOLDOUT_SEEDS=tuple(range(900,920))


def smooth(t):t=float(np.clip(t,0.,1.));return t*t*(3.-2.*t)


class Court:
    def __init__(self,xml=XML):
        self.xml=Path(xml)
        self.m=mj.MjModel.from_xml_path(str(xml));self.d=mj.MjData(self.m);m,d=self.m,self.d
        if (m.nq,m.nv,m.nu)!=(43,41,29) or not np.allclose(m.opt.gravity,[0,0,-9.81]) or m.opt.timestep!=.002:
            raise ValueError("Unexpected regulation-court ABI")
        self.hand=m.geom("right_rubber_hand_contact").id
        self.ball=m.geom("sports_ball").id
        self.floor=m.geom("floor").id
        if not math.isclose(m.geom_size[self.ball,0],.12) or not math.isclose(m.body_mass[m.body("sports_ball").id],.62):
            raise ValueError("Wrong regulation ball")
        self.pads={m.geom(f"{side}_contact_{i}").id for side in ("left","right") for i in range(4)}
        self.lo=m.actuator_ctrlrange[ARM,0];self.hi=m.actuator_ctrlrange[ARM,1]
        mj.mj_resetDataKeyframe(m,d,0);home=d.ctrl.copy()
        # Off-episode preparation only; use real force-limited actuators to settle.
        d.qpos[36:39]=(4,0,2);mj.mj_step(m,d,nstep=1500)
        ready=home.copy()
        for off in (0,6):ready[off],ready[off+3],ready[off+4]=-.22,.44,-.22
        ready[ARM]=HIGH
        for i in range(1000):
            t=(i+1)/1000;t=6*t**5-15*t**4+10*t**3
            d.ctrl[:]=home+(ready-home)*t;mj.mj_step(m,d)
        mj.mj_step(m,d,nstep=1000)
        self.initial_q=d.qpos.copy();self.initial_v=d.qvel.copy();self.ready=ready
        self.base_hand=d.geom_xpos[self.hand].copy()

    def run(self,p,seed,*,neutral=False,seconds=2.6,adaptive=None,stage2=None,stress=False):
        m,d=self.m,self.d;p=np.asarray(p,float)
        if p.shape!=(8,) or not np.isfinite(p).all() or np.any(p<LOWER) or np.any(p>UPPER):
            raise ValueError("Controller outside bounded parameter envelope")
        def parse_extra(extra):
            if extra is None:return False,0.,0.,0.,0.,0.,.24
            pred=False;fraction=height=0.
            if len(extra)==6:
                pred=True;fraction,height=map(float,extra[4:])
                if not (.20<=fraction<=1. and .38<=height<=.62):raise ValueError("Predicted strike out of envelope")
            elif len(extra)!=4:raise ValueError("Unknown adaptive parameter shape")
            lead_,center_,follow_,cap=map(float,extra[:4])
            if not (0<=lead_<=.20 and 0<=center_<=.5 and 0<=follow_<=.08 and .24<=cap<=.6):
                raise ValueError("Adaptive curriculum parameters out of envelope")
            return pred,fraction,height,lead_,center_,follow_,cap
        delay,down,up,bdelay,feedback,trim,tx,ty=p
        predictive,strike_fraction,contact_height,lead,center,follow,correction_cap=parse_extra(adaptive)
        active_adaptive=adaptive
        if stage2 is not None:
            stage2=np.asarray(stage2,float)
            if stage2.shape not in ((12,),(14,)) or not np.isfinite(stage2).all() or (stage2[:8]<LOWER).any() or (stage2[:8]>UPPER).any():raise ValueError("Stage-two controller outside envelope")
            parse_extra(stage2[8:])
        switched=False;second_floor_seen=False;second_floor_apex=0.;second_floor_vz=None
        rng=np.random.default_rng(seed);jitter=rng.uniform(-.012 if stress else -.006,.012 if stress else .006,3)
        initial_pos=np.r_[self.base_hand[:2]+FEED+jitter[:2],.32+jitter[2]]
        initial_vel=np.array([0.,0.,2.8+rng.uniform(-.16 if stress else -.08,.16 if stress else .08)])
        mj.mj_resetData(m,d);d.qpos[:]=self.initial_q;d.qvel[:]=self.initial_v;d.ctrl[:]=self.ready
        d.qpos[36:43]=[*initial_pos,1.,0.,0.,0.];d.qvel[35:41]=[*initial_vel,0.,0.,0.]
        mj.mj_forward(m,d)
        # No state writes beyond explicit initialization.
        previous_hand=False;grounded=False;pending=None;chain_hand=None;apex=initial_pos[2]
        phase=0;start=delay;stamp=-1.;unique_hand=0;cycles=0;free_bounces=0;dead_ticks=0
        contacts=[];max_force=peak_floor=excess=max_tilt=0.;min_height=2.;other_ticks=0
        reason="duration";lastctrl=HIGH.copy();jac=np.zeros((3,m.nv));jrot=np.zeros_like(jac);final_pads=set()
        first_floor_xy=None;first_floor_vxy=None;max_postfloor_apex=0.;ever_floor=False;valid=True
        for i in range(round(seconds/m.opt.timestep)):
            t=i*m.opt.timestep
            if phase==0:
                f=smooth((t-start)/down);target=HIGH+f*(LOW-HIGH);target[5]+=trim*f
            elif phase==1:
                f=smooth((t-stamp-follow)/up);target=LOW+(HIGH-LOW)*f;target[5]+=trim*(1-f)
            else:target=HIGH.copy()
            if i%5==0:
                if neutral:lastctrl=HIGH.copy()
                else:
                    mj.mj_jacGeom(m,d,jac,jrot,self.hand)
                    ball_xy=d.qpos[36:38]
                    lead_xy=lead*d.qvel[35:37]+center*(ball_xy-(self.base_hand[:2]+FEED))
                    err=np.clip(ball_xy+[tx,ty]+lead_xy-d.geom_xpos[self.hand,:2],-.20 if active_adaptive is not None else -.15,.20 if active_adaptive is not None else .15)
                    J=jac[:2,6+ARM]
                    adjust=J.T@np.linalg.solve(J@J.T+.015*np.eye(2),err)
                    lastctrl=np.clip(target+np.clip(feedback*adjust,-correction_cap,correction_cap),self.lo,self.hi)
            d.ctrl[ARM]=lastctrl;mj.mj_step(m,d)
            pos=d.qpos[36:39].copy();vel=d.qvel[35:38].copy();hand=floor=other=False;final_pads=set()
            if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or not np.isfinite(d.actuator_force).all():valid=False;reason="nonfinite";break
            excess=max(excess,float(np.max(np.maximum(d.actuator_force-m.actuator_forcerange[:,1],m.actuator_forcerange[:,0]-d.actuator_force))))
            for idx,ct in enumerate(d.contact[:d.ncon]):
                if ct.dist>0:continue
                pair={ct.geom1,ct.geom2}
                if self.ball in pair:
                    f=np.zeros(6);mj.mj_contactForce(m,d,idx,f)
                    if self.hand in pair:hand=True;max_force=max(max_force,float(f[0]))
                    elif self.floor in pair:floor=True;peak_floor=max(peak_floor,float(f[0]))
                    else:other=True
                if self.floor in pair:final_pads.update(pair&self.pads)
            if other:other_ticks+=1;pending=None;chain_hand=None
            apex=max(apex,float(pos[2]))
            if ever_floor:max_postfloor_apex=max(max_postfloor_apex,float(pos[2]))
            if second_floor_seen:second_floor_apex=max(second_floor_apex,float(pos[2]))
            # Latch floor until true rebound clearance. Persistent contact or
            # sub-centimetre rattling is never a second physical floor event.
            if floor and not grounded:
                contacts.append({"event":"floor","t":float(d.time),"position":pos.tolist(),"velocity":vel.tolist()})
                if first_floor_xy is None:
                    first_floor_xy=pos[:2].tolist();first_floor_vxy=vel[:2].tolist()
                ever_floor=True;grounded=True
                if cycles>=1 and not second_floor_seen:
                    second_floor_seen=True;second_floor_vz=float(vel[2])
                if stage2 is not None and not switched and chain_hand is not None:
                    # Real first floor contact changes controller stage, not any
                    # qpos/qvel. First-hit policy remains frozen and physical.
                    delay,down,up,bdelay,feedback,trim,tx,ty=stage2[:8]
                    active_adaptive=stage2[8:]
                    predictive,strike_fraction,contact_height,lead,center,follow,correction_cap=parse_extra(active_adaptive)
                    switched=True
                if chain_hand is not None and d.time-chain_hand>.02 and not hand and apex>=.30 and pending is None:
                    pending=float(d.time)
                else:pending=None;chain_hand=None;free_bounces+=1
                apex=float(pos[2]);phase=0;start=t+bdelay
            if not floor and pos[2]>.14:
                if grounded and predictive and vel[2]>0:
                    # Rebound has actually left the physical floor; predict the
                    # next reachable height from measured z/vz and gravity. Start
                    # the active downward swing late enough to add real energy.
                    peak=pos[2]+vel[2]**2/(2*9.81)
                    target_z=min(contact_height,max(.30,peak-.005))
                    discriminant=vel[2]**2-2*9.81*(target_z-pos[2])
                    hit=(vel[2]-math.sqrt(max(0.,discriminant)))/9.81
                    start=t+max(0.,hit-strike_fraction*down+bdelay*.25)
                    phase=0
                grounded=False
            if hand and not previous_hand and not floor:
                # Report any contact for audit, but reward ONLY the first contact
                # and full floor-separated cycles, never contact chatter.
                contacts.append({"event":"palm","t":float(d.time),"position":pos.tolist(),"velocity":vel.tolist()})
                if chain_hand is None and pending is None:
                    unique_hand+=1
                    chain_hand=float(d.time);apex=float(pos[2]);free_bounces=0
                elif pending is not None and d.time-pending>.02 and apex>=.30:
                    cycles+=1;unique_hand+=1
                    contacts.append({"event":"complete-hand-floor-hand","t":float(d.time),
                        "floorTime":pending,"reboundApexM":apex})
                    pending=None;chain_hand=float(d.time);apex=float(pos[2]);free_bounces=0
                # Feedback phase is contact-aware, including brief recontacts.
                if active_adaptive is None or phase!=1:phase=1;stamp=t
            if phase==1 and t-stamp>=up+follow:phase=2
            previous_hand=hand
            qw,qx,qy,qz=d.qpos[3:7]
            tilt=math.acos(float(np.clip(1-2*(qx*qx+qy*qy),-1,1)))
            max_tilt=max(max_tilt,tilt);min_height=min(min_height,float(d.qpos[2]))
            dead_ticks=dead_ticks+1 if pos[2]<.15 and abs(vel[2])<.4 else 0
            if d.qpos[2]<.65 or tilt>.45:reason="fall";break
            if np.linalg.norm(pos[:2]-self.base_hand[:2])>.55 or pos[2]>1.4:reason="lost";break
            if free_bounces>=2:reason="two-uncontrolled-bounces";break
            if dead_ticks>=150:reason="dead-ball";break
        valid=bool(valid and not any(w.number for w in d.warning))
        return {"seed":int(seed),"stress":bool(stress),"parameters":p.tolist(),"adaptive":None if adaptive is None else list(adaptive),"stage2":None if stage2 is None else stage2.tolist(),"neutral":neutral,
                "initialBallPosition":initial_pos.tolist(),"initialBallVelocity":initial_vel.tolist(),
                "valid":valid,"ballRespawns":0,"termination":reason,"elapsedSeconds":float(d.time),
                "cycles":cycles,"uniqueHandEvents":unique_hand,"otherBallContactTicks":other_ticks,
                "peakPalmNormalForceN":max_force,"peakFloorNormalForceN":peak_floor,"maxActuatorLimitExcessNm":excess,
                "minRootHeightM":min_height,"maxRootTiltRad":max_tilt,"finalFootPads":len(final_pads),
                "firstFloorXY":first_floor_xy,"firstFloorVXY":first_floor_vxy,
                "maxPostFloorApexM":max_postfloor_apex,"maxAfterSecondFloorApexM":second_floor_apex,"secondFloorVz":second_floor_vz,"events":contacts}

    def score(self,r):
        # Actual cycles dominate; no per-tick contact reward or tuning the feed.
        lateral=0. if r["firstFloorVXY"] is None else np.linalg.norm(r["firstFloorVXY"])
        return float(20*r["cycles"]+2*int(r["uniqueHandEvents"]>0)+2*r["maxPostFloorApexM"]
            -.8*lateral + .2*r["elapsedSeconds"] - min(5.,.05*r["otherBallContactTicks"])
            -20*(r["termination"]=="fall" or not r["valid"] or r["maxActuatorLimitExcessNm"]>1e-6)
            -10*max(r["maxRootTiltRad"]-.15,0))


def summary(rows):
    return {"episodes":len(rows),"completedCycles":sum(r["cycles"] for r in rows),
            "atLeastOne":sum(r["cycles"]>=1 for r in rows),"atLeastTwo":sum(r["cycles"]>=2 for r in rows),
            "falls":sum(r["termination"]=="fall" for r in rows),
            "valid":sum(r["valid"] for r in rows),"fullDuration":sum(r["termination"]=="duration" for r in rows)}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,required=True);p.add_argument("--generations",type=int,default=3,choices=range(0,6))
    args=p.parse_args()
    court=Court();rng=np.random.default_rng(4180)
    report={"schemaVersion":1,"kind":"regulation-ball-g1-stationary-dribble-curriculum","backend":"MuJoCo native CPU",
            "modelSha256":hashlib.sha256(XML.read_bytes()).hexdigest(),"gravity":[0,0,-9.81],"ballRadiusM":.12,"ballMassKg":.62,
            "fixedFeedOffset":FEED.tolist(),"physicsHz":500,"feedbackHz":100,"trainSeeds":TRAIN_SEEDS,"holdoutSeeds":HOLDOUT_SEEDS,
            "reset":{"qpos":court.initial_q.tolist(),"qvel":court.initial_v.tolist(),"ctrl":court.ready.tolist()},
            "highArmTargets":HIGH.tolist(),"lowArmTargets":LOW.tolist(),"train":[]}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    mean=CALIBRATED.copy();std=(UPPER-LOWER)*.17
    best=mean.copy();best_score=-1e9
    for generation in range(args.generations+1):
        population=[CALIBRATED] if generation==0 else np.clip(rng.normal(mean,std,(12,len(mean))),LOWER,UPPER)
        outcomes=[]
        for q in population:
            rows=[court.run(q,seed) for seed in TRAIN_SEEDS]
            score=float(np.mean([court.score(r) for r in rows]))
            outcomes.append((score,q))
            report["train"].append({"generation":generation,"parameters":q.tolist(),"reward":score,"episodes":rows})
            if score>best_score:best=q.copy();best_score=score;print("best",generation,score,summary(rows),q.tolist(),flush=True)
        if generation:
            outcomes.sort(key=lambda x:x[0],reverse=True)
            elite=np.stack([q for _,q in outcomes[:4]])
            mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.02*(UPPER-LOWER))
        args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")
    report["candidateParameters"]=best.tolist();report["holdout"]={}
    for label,q,neutral in (("neutral",CALIBRATED,True),("calibrated",CALIBRATED,False),("candidate",best,False)):
        rows=[court.run(q,s,neutral=neutral) for s in HOLDOUT_SEEDS]
        report["holdout"][label]={"summary":summary(rows),"episodes":rows}
        print(label,summary(rows),flush=True)
    args.out.write_text(json.dumps(report,separators=(",",":"),allow_nan=False)+"\n")


if __name__=="__main__":main()
