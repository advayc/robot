"""Native MuJoCo no-respawn validation of the external MIT G1 Brunson NPZ policy.

Original Brunson controller ABI and DribbleTracker concept: Amogh Shrivastava
(2026), MIT, pinned upstream source in fetch_brunson.py. This independent
evaluation uses exact upstream model/gains and true ball state as a simulator
oracle, NOT camera perception or a claim that the original MJX results replay
unchanged. The ball is only initialized once per episode, then never reset.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import mujoco as mj
import numpy as np

from .fetch_brunson import NPZ_SHA,GITHUB_REV,HF_REV

ACTION_SCALE=np.array([.55,.35,.55,.35,.44,.44,.55,.35,.55,.35,.44,.44,.55,.44,.44,
                       .8,.8,.8,.8,.8,.25,.25,.8,.8,.8,.8,.8,.25,.25],np.float32)
BALL_R=.11926
DT=.02


class NumericActor:
    def __init__(self,path,expected_sha=NPZ_SHA):
        b=Path(path).read_bytes()
        sha=hashlib.sha256(b).hexdigest()
        if expected_sha is not None and sha!=expected_sha:
            raise ValueError("Numeric policy checksum mismatch")
        with np.load(path,allow_pickle=False) as w:
            mean=np.asarray(w["obs_mean"],np.float32); std=np.asarray(w["obs_std"],np.float32)
            n=int(w["n_layers"])
            self.layers=[(np.asarray(w[f"w{i}"],np.float32),np.asarray(w[f"b{i}"],np.float32)) for i in range(n)]
        sizes=[115,512,256,128,58]
        if n!=4 or mean.shape!=(115,) or std.shape!=(115,) or not np.isfinite(mean).all() or (
            not np.isfinite(std).all() or np.any(std<=0)):
            raise ValueError("Unexpected 115-element actor normalization contract")
        for i,(W,b) in enumerate(self.layers):
            if W.shape!=(sizes[i],sizes[i+1]) or b.shape!=(sizes[i+1],) or not (
                np.isfinite(W).all() and np.isfinite(b).all()):
                raise ValueError("Unexpected actor tensor shape/nonfinite data")
        self.mean,self.std=mean,std
        self.sha256=sha

    def act(self,obs):
        x=(np.asarray(obs,np.float32)-self.mean)/self.std
        if x.shape!=(115,) or not np.isfinite(x).all():
            raise ValueError("Invalid actor observation")
        for i,(W,b) in enumerate(self.layers):
            x=x@W+b
            if i<len(self.layers)-1:
                x=x/(1.+np.exp(np.clip(-x,-80.,80.)))
        result=np.tanh(x[:29]).astype(np.float32)
        if not np.isfinite(result).all():
            raise ValueError("Nonfinite actor output")
        return result


def yaw_matrix(q):
    w,x,y,z=q
    yaw=np.arctan2(2*(w*z+x*y),1-2*(y*y+z*z))
    c,s=np.cos(yaw),np.sin(yaw)
    return np.array([[c,-s,0],[s,c,0],[0,0,1]])


class CueTracker:
    """Licensed upstream tracker semantics, explicitly separate from true-contact score."""
    def __init__(self,first_hand):
        self.next_hand=first_hand;self.expect=0;self.since_bounce=0.;self.airborne=True
        self.prev_vz=0.;self.apex=0.

    def cue(self,stance):
        return np.array([1. if self.next_hand==1 else -1.,1. if self.expect else -1.,
                         min(self.since_bounce,1.),1. if stance==0 else -1.],np.float32)

    def update(self,pos,vel,feet,hand_contact,body_left):
        z,vz=float(pos[2]),float(vel[2])
        on_floor=z<BALL_R+.02
        reversal=self.prev_vz<-.3 and vz>.2 and z<BALL_R+.12
        bounce=self.airborne and (on_floor or reversal)
        self.airborne=not on_floor;self.prev_vz=vz
        self.since_bounce=0. if bounce else self.since_bounce+DT
        if bounce:
            in_gate,dir_ok=gate_test(pos,vel,feet,self.next_hand,body_left)
            if self.expect and in_gate and dir_ok and self.apex>=.30:
                self.next_hand=1-self.next_hand
            self.expect=0
            self.apex=0.
        else:
            self.apex=max(self.apex,z)
        for h in (0,1):
            if hand_contact[h]:
                self.next_hand=h;self.expect=1


def gate_test(pos,vel,feet,hand,body_left):
    center=.5*(feet[0,:2]+feet[1,:2])
    delta=feet[0,:2]-feet[1,:2]
    half=.5*np.linalg.norm(delta)+1e-6
    axis=delta/(2*half)
    normal=np.array([-axis[1],axis[0]])
    normal*=np.sign(np.dot(normal,body_left[:2])+1e-9)
    diff=pos[:2]-center
    inside=abs(np.dot(diff,axis))<.8*half and abs(np.dot(diff,normal))<.15
    direction=(1. if hand==1 else -1.)*np.dot(vel[:2],normal)>.05
    return bool(inside),bool(direction)


class NativeCourt:
    def __init__(self,root):
        self.root=Path(root)
        self.model=mj.MjModel.from_xml_path(str(self.root/"assets/g1_dribble_scene.xml"))
        self.data=mj.MjData(self.model)
        m=self.model
        if (m.nq,m.nv,m.nu)!=(43,41,29) or not math.isclose(m.opt.timestep,.002,abs_tol=1e-9):
            raise ValueError("Upstream model does not match exact G1 29-DoF/500Hz contract")
        self.hands=[m.geom(s+"_hand_collision").id for s in ("left","right")]
        self.ball=m.geom("ball").id
        self.floor=m.geom("floor").id
        self.pelvis_site=m.site("imu_in_pelvis").id
        self.feet_sites=[m.site(s+"_foot").id for s in ("left","right")]
        self.pelvis_body=m.body("pelvis").id
        self.key_ids=[m.keyframe("stance_"+s+"_front").id for s in ("left","right")]

    def reset(self,seed,mode):
        m,d=self.model,self.data
        rng=np.random.default_rng(seed); stance=seed%2
        mj.mj_resetDataKeyframe(m,d,self.key_ids[stance])
        stance_q=d.qpos[7:36].copy();stance_ctrl=d.ctrl.copy()
        mj.mj_forward(m,d)
        pelvis=d.site_xpos[self.pelvis_site].copy()
        R=yaw_matrix(d.sensor("pelvis_quat").data)
        side=-1. if stance==0 else 1.
        if mode=="drop":
            ball_pos=pelvis+R@np.array([.22,.30*side,0.])
            ball_pos[2]=.50
            ball_pos+=rng.uniform(-.015,.015,3)
            ball_vel=np.zeros(3)
        elif mode=="incoming":
            ball_pos=pelvis+R@np.array([.32,.30*side,0.])
            ball_pos[2]=.38
            ball_pos+=rng.uniform(-.015,.015,3)
            feet=d.site_xpos[self.feet_sites]
            destination=feet.mean(0)
            tf=rng.uniform(.15,.28)
            ball_vel=np.r_[(destination[:2]-ball_pos[:2])/tf,
                           min(-((ball_pos[2]-BALL_R)/tf-.5*9.81*tf),0.)]
        else:raise ValueError("Only explicit drop or incoming-ball reset is supported")
        d.qpos[36:39]=ball_pos;d.qpos[39:43]=(1,0,0,0)
        d.qvel[35:38]=ball_vel;d.qvel[38:41]=0
        mj.mj_forward(m,d)
        return stance,stance_q,stance_ctrl,ball_pos.copy(),ball_vel.copy()

    def episode(self,actor,seed,mode,seconds):
        m,d=self.model,self.data
        stance,stance_q,stance_ctrl,initial_ball,initial_vel=self.reset(seed,mode)
        reset={"qpos":d.qpos.tolist(),"qvel":d.qvel.tolist(),"ctrl":d.ctrl.tolist()}
        tracker=CueTracker(1-stance);last_action=np.zeros(29,np.float32);history=None
        hand_or=np.zeros(2,bool)
        event_log=[];previous_touch=set();previous_floor=False;handler=None;pending=None
        apex=float(d.qpos[38]);cycles=crossovers=0;floor_bounces=0;contacts=0
        dead_steps=free_bounces=0
        peak_force=0.;peak_floor_force=0.;max_excess=0.;max_tilt=0.;min_height=2.
        trace=[];observations=[];actions=[];reason="duration";valid=True
        for k in range(round(seconds/DT)):
            R=yaw_matrix(d.sensor("pelvis_quat").data)
            pelvis=d.site_xpos[self.pelvis_site].copy()
            pv=d.sensor("global_linvel_pelvis").data
            feet=d.site_xpos[self.feet_sites]
            pos=d.qpos[36:39].copy();vel=d.qvel[35:38].copy()
            # True ball-state oracle in the exact published yaw-relative ABI.
            relative=np.r_[R.T@(pos-pelvis),R.T@(vel-pv)].astype(np.float32)
            history=np.tile(relative[None],(3,1)) if history is None else np.concatenate([relative[None],history[:-1]])
            if k:tracker.update(pos,vel,feet,hand_or,R[:,1])
            gravity=d.site_xmat[self.pelvis_site].reshape(3,3).T@np.array([0.,0.,-1.])
            obs=np.r_[d.sensor("gyro_pelvis").data,gravity,d.qpos[7:36]-stance_q,
                      d.qvel[6:35],last_action,history.ravel(),tracker.cue(stance)].astype(np.float32)
            action=np.zeros(29,np.float32) if actor is None else actor.act(obs)
            last_action=action
            if k<100:observations.append(obs.tolist());actions.append(action.tolist())
            target=stance_ctrl+action*ACTION_SCALE
            d.ctrl[:]=np.clip(target,m.actuator_ctrlrange[:,0],m.actuator_ctrlrange[:,1])
            hand_or[:]=False
            for _ in range(10):
                mj.mj_step(m,d)
                pose=d.qpos[36:39].copy();velocity=d.qvel[35:38].copy()
                force=d.actuator_force;limits=m.actuator_forcerange
                if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or not np.isfinite(force).all():
                    valid=False;reason="nonfinite";break
                max_excess=max(max_excess,float(np.max(np.maximum(force-limits[:,1],limits[:,0]-force))))
                touching=set();floor=False;other_contact=False
                for j,c in enumerate(d.contact[:d.ncon]):
                    if c.dist>0 or self.ball not in (c.geom1,c.geom2):continue
                    other=c.geom1 if c.geom2==self.ball else c.geom2
                    if other in self.hands:
                        h=self.hands.index(other);touching.add(h);hand_or[h]=True
                        f=np.zeros(6);mj.mj_contactForce(m,d,j,f);peak_force=max(peak_force,float(f[0]))
                    elif other==self.floor:
                        floor=True;f=np.zeros(6);mj.mj_contactForce(m,d,j,f);peak_floor_force=max(peak_floor_force,float(f[0]))
                    else:other_contact=True
                apex=max(apex,float(pose[2]))
                if other_contact:
                    # No credit when the path touched a non-hand/non-floor collider.
                    handler=None;pending=None
                if floor and not previous_floor:
                    floor_bounces+=1
                    if handler is not None and not touching and apex>=.30 and pending is None:
                        feet_now=d.site_xpos[self.feet_sites]
                        inside,direction=gate_test(pose,velocity,feet_now,handler,R[:,1])
                        pending={"hand":handler,"time":float(d.time),"gate":inside,"direction":direction,
                                 "apex":apex,"bounceXY":pose[:2].tolist()}
                        event_log.append({"event":"floor-after-hand",**pending})
                    else:
                        pending=None;handler=None;free_bounces+=1
                    apex=0.
                new_touch=touching-previous_touch
                if new_touch and not floor:
                    if len(new_touch)==1:
                        h=next(iter(new_touch));contacts+=1
                        event_log.append({"event":"hand-contact","hand":h,"time":float(d.time)})
                        if pending and d.time-pending["time"]>.01 and apex>=.30:
                            cycles+=1
                            crossover=bool(h!=pending["hand"] and pending["gate"] and pending["direction"])
                            crossovers+=int(crossover)
                            event_log.append({"event":"completed-physical-cycle","pushingHand":pending["hand"],
                                "receivingHand":h,"floorTime":pending["time"],"time":float(d.time),
                                "crossover":crossover,"reboundApex":apex})
                        handler=h;pending=None;free_bounces=0;apex=float(pose[2])
                    else:
                        handler=None;pending=None
                previous_touch=touching;previous_floor=floor
                min_height=min(min_height,float(d.site_xpos[self.pelvis_site][2]))
                pelvis_up=d.sensor("upvector_pelvis").data[2];torso_up=d.sensor("upvector_torso").data[2]
                max_tilt=max(max_tilt,math.acos(float(np.clip(pelvis_up,-1.,1.))))
                if d.site_xpos[self.pelvis_site][2]<.45 or torso_up<.5 or pelvis_up<.5:
                    reason="fall";break
                if np.linalg.norm((pose-d.site_xpos[self.pelvis_site])[:2])>1. or pose[2]>1.3:
                    reason="ball-lost";break
                dead_steps=dead_steps+1 if pose[2]<BALL_R+.03 and abs(velocity[2])<.4 else 0
                if dead_steps>=250:reason="dead-ball";break
                if free_bounces>=2:reason="two-uncontrolled-floor-bounces";break
            trace.append(d.qpos.copy())
            if reason!="duration":break
        valid=bool(valid and not any(w.number for w in d.warning))
        return {"seed":seed,"mode":mode,"stance":stance,"initialBallPosition":initial_ball.tolist(),
                "initialBallVelocity":initial_vel.tolist(),"valid":valid,"termination":reason,
                "fell":reason=="fall","elapsedSeconds":float(d.time),"physicalCycles":cycles,
                "physicalCrossovers":crossovers,"floorBounces":floor_bounces,"newSingleHandContacts":contacts,
                "peakHandNormalForceN":peak_force,"peakFloorNormalForceN":peak_floor_force,"maxActuatorLimitExcessNm":max_excess,
                "minPelvisHeightM":min_height,"maxRootTiltRad":max_tilt,"ballRespawns":0,
                "reset":reset,"observations":observations,"actions":actions,"events":event_log},np.stack(trace) if trace else np.empty((0,43))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--upstream",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--weights",type=Path)
    p.add_argument("--expected-sha256",default=NPZ_SHA)
    p.add_argument("--episodes",type=int,default=6)
    p.add_argument("--seconds",type=float,default=20.)
    p.add_argument("--seed",type=int,default=1000)
    args=p.parse_args()
    if not 2<=args.episodes<=24 or not 1<=args.seconds<=20:
        raise ValueError("Bounded native evaluation supports 2–24 episodes and 1–20 s")
    actor=NumericActor(args.weights or args.upstream/"policy_weights.npz",args.expected_sha256)
    court=NativeCourt(args.upstream)
    report={"schemaVersion":1,"kind":"external-brunson-native-no-respawn-evaluation",
            "sourceRevision":GITHUB_REV,"weightRevision":HF_REV,"weightsSha256":actor.sha256,
            "provider":"Amogh Shrivastava / G1 Brunson (MIT external source)",
            "backend":{"engine":"native MuJoCo","version":mj.__version__,"device":"cpu"},
            "observation":"exact documented 115-element actor ABI and native simulator oracle ball state; no vision claim",
            "noRespawn":True,"controlHz":50,"physicsTimestep":float(court.model.opt.timestep),
            "gravity":court.model.opt.gravity.tolist(),"results":{}}
    args.out.mkdir(parents=True,exist_ok=True)
    for label,policy in (("externalActor",actor),("neutral",None)):
        rows=[];best=None
        for i in range(args.episodes):
            row,trajectory=court.episode(policy,args.seed+i,"drop" if i<args.episodes//2 else "incoming",args.seconds)
            rows.append(row)
            if best is None or row["physicalCycles"]>best[0]["physicalCycles"]:
                best=(row,trajectory)
            print(label,{k:v for k,v in row.items() if k not in ("events","initialBallPosition","initialBallVelocity","reset","observations","actions")},flush=True)
        report["results"][label]={"episodes":rows,"totalCycles":sum(r["physicalCycles"] for r in rows),
            "totalCrossovers":sum(r["physicalCrossovers"] for r in rows),
            "falls":sum(r["fell"] for r in rows),"meanElapsedSeconds":float(np.mean([r["elapsedSeconds"] for r in rows])),
            "fullDurationEpisodes":sum(r["termination"]=="duration" for r in rows)}
        np.savez_compressed(args.out/(label+"-best-native-trajectory.npz"),qpos=best[1],dt=DT,
                            seed=best[0]["seed"],mode=best[0]["mode"])
    (args.out/"brunson-native-no-respawn.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print({k:{a:b for a,b in v.items() if a!="episodes"} for k,v in report["results"].items()},flush=True)


if __name__=="__main__":
    main()
