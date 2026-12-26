"""Independent actual G1 badminton wrist-racket task (simulation only).

Retains the original free-base G1 joints, force-limited position servos and
collision groups. An incoming shuttle is initialized only at reset; during the
attempt it follows gravity, physical collisions and quadratic aerodynamic drag
applied at an approximate feather center of pressure. No motion teleport or
ball velocity injection occurs after reset.
"""
from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
import hashlib
import math
import mujoco as mj
import numpy as np

XML = Path(__file__).resolve().parents[2] / "public/arena/g1-badminton.xml"
DT = .002
CONTROL_STEPS = 10
DRAG = .001
ANG_DRAG = .000002
PRESSURE = np.array([0.,0.,.045])
NET_TOP = 1.524
CLEARANCE_RADIUS = .075
BASE_POS = -2.15
STEPS = 2300


def digest():
    return hashlib.sha256(XML.read_bytes()).hexdigest()


def cubic(x):
    x=float(np.clip(x,0,1))
    return x*x*(3-2*x)


def z_to(vector):
    """Quaternion pointing the trailing feather axis along the given direction."""
    v=np.asarray(vector,dtype=float)
    v/=np.linalg.norm(v)
    if v[2]<-.999999:return np.array([0.,1.,0.,0.])
    q=np.r_[1+v[2],np.cross([0.,0.,1.],v)]
    return q/np.linalg.norm(q)


@dataclass
class Result:
    hit:bool
    active:bool
    net_hit:bool
    clearance:float|None
    landing_x:float|None
    landing_y:float|None
    recovered:bool
    valid:bool
    score:bool
    max_tilt:float
    min_root_height:float
    final_height:float
    final_tilt:float
    final_speed:float
    final_pads:int
    max_racket_speed:float
    contact_time:float|None
    hit_racket_speed:float|None
    max_outbound_speed:float
    minimum_gap:float
    leg_command_delta:float
    measured_leg_delta:float
    first_contact_pair:tuple[str,str]|None
    crossing_time:float|None


class HumanoidBadminton:
    def __init__(self):
        self.model=mj.MjModel.from_xml_path(str(XML))
        self.data=mj.MjData(self.model)
        m=self.model
        assert (m.nq,m.nv,m.nu)==(43,41,29)
        assert np.allclose(m.opt.gravity,(0,0,-9.81))
        assert abs(m.body_mass[m.body("sports_shuttle").id]-.005)<1e-8
        self.shuttle=m.body("sports_shuttle").id
        self.shuttle_geoms={m.geom("shuttle_cork").id,m.geom("shuttle_skirt").id}
        self.racket=m.site("racket_center").id
        self.normal=m.site("racket_normal_tip").id
        self.racket_geoms={m.geom("racket_face").id,*[m.geom(f"racket_rim_{i}").id for i in range(24)]}
        self.net={m.geom("net").id,m.geom("net_post_left").id,m.geom("net_post_right").id}
        self.floor=m.geom("floor").id
        self.pads={m.geom(f"{s}_contact_{i}").id for s in ("left","right") for i in range(4)}
        self.low=m.actuator_ctrlrange[:,0].copy();self.high=m.actuator_ctrlrange[:,1].copy()

    def make_ready(self,right_arm=None):
        m,d=self.model,self.data
        mj.mj_resetDataKeyframe(m,d,0)
        home=d.ctrl.copy()
        d.qpos[0]=BASE_POS
        d.qpos[36:39]=(5,2,3)
        mj.mj_forward(m,d)
        mj.mj_step(m,d,nstep=1500)
        ready=home.copy()
        for off in (0,6):ready[off],ready[off+3],ready[off+4]=-.15,.3,-.15
        ready[22:29]=right_arm if right_arm is not None else [-2.3,0,.75,1.5,-1.5,1.5,0]
        ready[15:22]=[.2,.22,0,1.2,0,0,0]
        self.check_ctrl(ready)
        for k in range(1000):
            t=(k+1)/1000
            d.ctrl[:]=home+(ready-home)*(6*t**5-15*t**4+10*t**3)
            mj.mj_step(m,d)
        mj.mj_step(m,d,nstep=500)
        return {"qpos":d.qpos[:36].copy(),"qvel":d.qvel[:35].copy(),"ctrl":ready.copy(),
                "racket":d.site_xpos[self.racket].copy(),
                "tilt":2*math.acos(min(1.,abs(float(d.qpos[3]))))}

    def check_ctrl(self,ctrl):
        if not np.isfinite(ctrl).all() or np.any(ctrl<self.low-1e-9) or np.any(ctrl>self.high+1e-9):
            raise ValueError("G1 target exceeds the original actuator limits")

    def reset(self,snapshot,serve_position,serve_velocity):
        m,d=self.model,self.data
        mj.mj_resetData(m,d)
        d.qpos[:36]=snapshot["qpos"]
        d.qvel[:35]=snapshot["qvel"]
        d.ctrl[:]=snapshot["ctrl"]
        d.qpos[36:39]=serve_position
        d.qpos[39:43]=z_to(-np.asarray(serve_velocity))
        d.qvel[35:38]=serve_velocity
        d.qvel[38:41]=0
        mj.mj_forward(m,d)

    def drag(self):
        m,d=self.model,self.data
        velocity=d.qvel[35:38].copy()
        # Force from measured current velocity. Feather center of pressure
        # trails cork and generates restoring torque; approximate aero model,
        # designed around the measured 5g shuttle and ~7m/s terminal speed.
        f=-DRAG*np.linalg.norm(velocity)*velocity
        angular=np.zeros(6)
        mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_BODY,self.shuttle,angular,0)
        offset=d.xmat[self.shuttle].reshape(3,3)@PRESSURE
        torque=np.cross(offset,f)-ANG_DRAG*angular[:3]
        d.xfrc_applied[self.shuttle,:3]=f
        d.xfrc_applied[self.shuttle,3:]=torque

    def shuttle_com_velocity(self):
        """World COM linear velocity from free-joint origin and local angular velocity."""
        d=self.data
        rot=np.empty(9)
        mj.mju_quat2Mat(rot,d.qpos[39:43])
        R=rot.reshape(3,3)
        omega=R@d.qvel[38:41]
        offset=R@self.model.body_ipos[self.shuttle]
        return d.qvel[35:38]+np.cross(omega,offset)

    def observe(self,last_action,target=(0.,0.,0.)):
        """PPO-compatible rich observable state (proprioception + relative
        shuttle position/velocity, racket center/normal, target context).
        Training policy should infer at 50Hz (10 fixed physics steps)."""
        d=self.data
        pelvis=self.model.body("pelvis").id
        rot=d.xmat[pelvis].reshape(3,3)
        return np.r_[rot.T @ np.array([0.,0.,-1.]),d.qvel[3:6],
                     d.qpos[7:36]-d.ctrl,d.qvel[6:35],last_action,
                     rot.T @ (d.qpos[36:39]-d.qpos[:3]),
                     rot.T @ (d.qvel[35:38]-d.qvel[:3]),
                     rot.T @ (d.site_xpos[self.racket]-d.qpos[:3]),
                     rot.T @ ((d.site_xpos[self.normal]-d.site_xpos[self.racket])/.05),
                     np.asarray(target),d.time]

    def policy_step(self,action,ready):
        """Bounded full-body residual action for future PPO, no trained claim."""
        action=np.asarray(action,dtype=float)
        if action.shape!=(29,) or not np.isfinite(action).all():raise ValueError("29 finite actions required")
        target=np.clip(ready+.35*np.clip(action,-1,1),self.low,self.high)
        self.data.ctrl[:]=target
        for _ in range(CONTROL_STEPS):
            self.drag();mj.mj_step(self.model,self.data)

    def run(self,snapshot,serve_position,serve_velocity,swing_arm,start=.45,duration=.3,
            recover_start=1.0,recover_duration=.75,leg_delta=.05,trace=False,feedback=None,feedback_until=.28,joint_controller=None):
        m,d=self.model,self.data
        self.reset(snapshot,serve_position,serve_velocity)
        pre=snapshot["ctrl"];swing=pre.copy();swing[22:29]=swing_arm
        # A real coordinated knee/hip extension supports the shot; all leg
        # joints still use bounded original position servos and free-base
        # physics. This is athletic stance motion, not a walking claim.
        for off in (0,6):
            swing[off]+=leg_delta/2;swing[off+3]-=leg_delta;swing[off+4]+=leg_delta/2
        self.check_ctrl(swing)
        seen=active=net_hit=False
        clearance=landing_x=landing_y=contact_time=hit_speed=None
        prev=d.qpos[36:39].copy();max_tilt=0.;min_height=float(d.qpos[2])
        max_racket_speed=max_outbound=0.;gap=10.;valid=True
        final_pads=set();log=[]
        measured_leg_delta=0.;first_contact_pair=None;crossing_time=None
        initial_legs=d.qpos[7:19].copy()
        last_x=d.site_xpos[self.racket].copy()
        for tick in range(STEPS):
            t=tick*DT
            # Optional measured shuttle-state feedback before committing a
            # strike. Once the stroke begins, no unphysical changes or
            # intervention in the actual ball motion are allowed.
            if feedback is not None and tick % CONTROL_STEPS == 0 and t<min(start,feedback_until):
                choice=np.asarray(feedback(d.qpos[36:39].copy(),d.qvel[35:38].copy(),t),dtype=float)
                if choice.shape!=(9,) or not np.isfinite(choice).all():raise ValueError("invalid flight-conditioned control")
                swing[22:29]=choice[:7];self.check_ctrl(swing)
                start=max(t+CONTROL_STEPS*DT,float(choice[7]));duration=float(choice[8])
                if not (.14<=duration<=.65 and start<=.86):raise ValueError("flight-conditioned timing outside bounded envelope")
                recover_start=max(1.,start+duration+.1)
            a=cubic((t-start)/duration);b=cubic((t-recover_start)/recover_duration)
            if joint_controller is None:
                d.ctrl[:]=(pre+(swing-pre)*a)*(1-b)+pre*b
            elif tick%CONTROL_STEPS==0:
                control=np.asarray(joint_controller(self,t),dtype=float)
                if control.shape!=(29,):raise ValueError("29 actual joint targets required")
                self.check_ctrl(control);d.ctrl[:]=control
            self.drag()
            before_v=self.shuttle_com_velocity()
            drag_force=d.xfrc_applied[self.shuttle,:3].copy()
            mj.mj_step(m,d)
            pos=d.qpos[36:39].copy()
            actual=d.site_xpos[self.racket].copy();racket_v=(actual-last_x)/DT
            last_x=actual
            normal=(d.site_xpos[self.normal]-actual)/.05
            racket_speed=float(np.linalg.norm(racket_v));max_racket_speed=max(max_racket_speed,racket_speed)
            if not seen:gap=min(gap,float(np.linalg.norm(actual-pos)))
            final_pads=set();shuttle_contacts=[]
            for ct in d.contact[:d.ncon]:
                if ct.dist>0:continue
                pair={ct.geom1,ct.geom2}
                if pair&self.shuttle_geoms:shuttle_contacts.extend(mj.mj_id2name(m,mj.mjtObj.mjOBJ_GEOM,x) for x in pair-self.shuttle_geoms)
                if not seen and pair&self.shuttle_geoms and pair&self.racket_geoms:
                    seen=True;contact_time=float(d.time);hit_speed=racket_speed
                    first_contact_pair=(mj.mj_id2name(m,mj.mjtObj.mjOBJ_GEOM,ct.geom1),mj.mj_id2name(m,mj.mjtObj.mjOBJ_GEOM,ct.geom2))
                    active=bool(start<t<start+duration+.15 and racket_speed>.3)
                if seen and pair&self.shuttle_geoms and pair&self.net:net_hit=True
                if self.floor in pair:
                    final_pads.update(pair & self.pads)
                    if landing_x is None and pair&self.shuttle_geoms:
                        landing_x,landing_y=float(pos[0]),float(pos[1])
            if seen:
                max_outbound=max(max_outbound,float(d.qvel[35]))
                if clearance is None and prev[0]<0<=pos[0]:
                    f=-prev[0]/(pos[0]-prev[0]);clearance=float(prev[2]+f*(pos[2]-prev[2])-NET_TOP-CLEARANCE_RADIUS);crossing_time=float(d.time)
            tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))));max_tilt=max(max_tilt,tilt);min_height=min(min_height,float(d.qpos[2]))
            if trace and tick%10==0:
                log.append({"time":float(d.time),"racket":actual.tolist(),"normal":normal.tolist(),"shuttle":pos.tolist(),
                            "vel":d.qvel[35:38].tolist(),"racketVel":racket_v.tolist(),"tilt":tilt,
                            "height":float(d.qpos[2]),"seen":seen,"active":active,"shuttleContacts":shuttle_contacts,
                            "acceleration":((self.shuttle_com_velocity()-before_v)/DT).tolist(),
                            "expectedFreeAcceleration":(m.opt.gravity+drag_force/m.body_mass[self.shuttle]).tolist()})
            measured_leg_delta=max(measured_leg_delta,float(np.max(np.abs(d.qpos[7:19]-initial_legs))))
            prev=pos
            valid=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and abs(d.time-(tick+1)*DT)<1e-5)
            if not valid or d.qpos[2]<.45:break
        valid=valid and not any(w.number for w in d.warning)
        final_tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))));final_speed=float(np.linalg.norm(d.qvel[:6]))
        recovered=bool(valid and d.qpos[2]>=.72 and final_tilt<=.16 and final_speed<=.15 and len(final_pads)>=6)
        score=bool(valid and seen and active and not net_hit and clearance is not None and clearance>0 and
                   landing_x is not None and .02<=landing_x<=6.7-CLEARANCE_RADIUS and abs(landing_y)<=2.59-CLEARANCE_RADIUS)
        result=Result(seen,active,net_hit,clearance,landing_x,landing_y,recovered,valid,score,max_tilt,min_height,
                      float(d.qpos[2]),final_tilt,final_speed,len(final_pads),max_racket_speed,contact_time,hit_speed,max_outbound,gap,leg_delta,measured_leg_delta,first_contact_pair,crossing_time)
        return (result,log) if trace else result
