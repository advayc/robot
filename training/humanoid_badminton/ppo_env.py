"""CPU reference whole-body control environment for future GPU PPO.

Gymnasium-like reset/step interface, no training or checkpoint claim. Actor
commands all 29 G1 servos at 50 Hz, MuJoCo runs at 500 Hz. No scripted stroke
or episode mid-reset. The observation ABI is fixed here for future training.
"""
from collections import deque
import math
import numpy as np
import mujoco as mj
from .env import HumanoidBadminton, DT, CONTROL_STEPS, STEPS, NET_TOP, CLEARANCE_RADIUS
from .calibrate import context

class BadmintonPPO:
    action_size=29
    observation_size=144
    def __init__(self, seed=2027, stage='strike'):
        if stage not in ('stance','footwork','strike','return'):raise ValueError('Unknown curriculum stage')
        self.stage=stage
        self.sim=HumanoidBadminton()
        self.rng=np.random.default_rng(seed)
        self.ready=self.sim.make_ready()
        self.history=deque(maxlen=5)
        self.action=np.zeros(29)
        self.finished=True

    def reset(self, seed=None, *, serve=None):
        if seed is not None:self.rng=np.random.default_rng(seed)
        if serve is None:
            if self.stage in ('stance','footwork'):serve=(8.,3.55,-.3)
            elif self.stage=='strike':serve=(self.rng.uniform(8.85,9.15),self.rng.uniform(3.35,3.45),self.rng.uniform(-.32,-.28))
            else:serve=(self.rng.uniform(7.5,10.),self.rng.uniform(3.,3.85),self.rng.uniform(-.65,-.05))
        c=context('episode',*map(float,serve),.45)
        self.sim.reset(self.ready,c['position'],c['velocity'])
        self.action.fill(0);self.history.clear();self.finished=False
        self.hit=False;self.active=False;self.net_hit=False;self.clearance=None;self.landing=None;self.pads=set()
        self.racket_prev=self.sim.data.site_xpos[self.sim.racket].copy()
        self.pos_prev=self.sim.data.qpos[36:39].copy()
        self.target=np.array([2.3,0.,0.])
        self.root_start=self.sim.data.qpos[:3].copy()
        if self.stage in ('stance','footwork'):
            self.target=self.root_start.copy()
            if self.stage=='footwork':
                self.target[:2]+=self.rng.uniform(-.20,.20,size=2)
        self.prior_distance=float(np.linalg.norm(self.target[:2]-self.root_start[:2]))
        self.foot_bodies=[self.sim.model.body(s+'_ankle_roll_link').id for s in ('left','right')]
        self.foot_start=self.sim.data.xpos[self.foot_bodies].copy()
        self.max_foot_travel=0.;self.max_foot_lift=0.
        self.step_count=0;self.max_step=0.;self.energy=0.
        self._contact()
        for _ in range(5):self.history.append(self._shuttle_relative())
        return self._obs(),{'stage':self.stage,'serve':c}

    def _shuttle_relative(self):
        d=self.sim.data;R=d.xmat[self.sim.model.body('pelvis').id].reshape(3,3)
        return np.r_[R.T@(d.qpos[36:39]-d.qpos[:3]),R.T@(d.qvel[35:38]-d.qvel[:3])]

    def _obs(self):
        e=self.sim;d=e.data;m=e.model;R=d.xmat[m.body('pelvis').id].reshape(3,3)
        # 3+3+3+29+29+29+30+3+3+3+8+1 =144. Actor
        # receives local gravity/gyro, root velocity,
        # bounded joints, action history, 100ms shuttle flight history,
        # actual racket center/normal and goal are actor-visible.
        obs=np.r_[R.T@np.array([0.,0.,-1.]),d.qvel[3:6],R.T@d.qvel[:3],
                  d.qpos[7:36]-self.ready['ctrl'],d.qvel[6:35],self.action,*self.history,
                  R.T@(d.site_xpos[e.racket]-d.qpos[:3]),
                  R.T@((d.site_xpos[e.normal]-d.site_xpos[e.racket])/.05),
                  R.T@(self.target-d.qpos[:3]),
                  [float(i in self.pads) for i in sorted(e.pads)],d.time/(STEPS*DT)]
        assert len(obs)==self.observation_size
        return np.asarray(obs,dtype=np.float32)

    def _contact(self, active=True):
        e=self.sim;d=e.data;r=0.;self.pads=set()
        pos=d.qpos[36:39].copy()
        racket=d.site_xpos[e.racket].copy()
        racket_speed=float(np.linalg.norm(racket-self.racket_prev)/DT)
        for ct in d.contact[:d.ncon]:
            if ct.dist>0:continue
            pair={ct.geom1,ct.geom2}
            if e.floor in pair:self.pads.update(pair&e.pads)
            shuttle=bool(pair&e.shuttle_geoms)
            if not self.hit and shuttle and pair&e.racket_geoms:
                self.hit=True;self.active=bool(active and racket_speed>.3)
                r+=3. if self.active else -.5
            if self.hit and shuttle and pair&e.net and not self.net_hit:
                self.net_hit=True;r-=2.
            if self.landing is None and shuttle and e.floor in pair:
                self.landing=pos[:2].copy()
        if self.hit and self.clearance is None and self.pos_prev[0]<0<=pos[0]:
            f=-self.pos_prev[0]/(pos[0]-self.pos_prev[0])
            self.clearance=float(self.pos_prev[2]+f*(pos[2]-self.pos_prev[2])-NET_TOP-CLEARANCE_RADIUS)
            r+=2. if self.clearance>0 else -1.
        self.pos_prev=pos;self.racket_prev=racket
        return r

    def step(self, action):
        if self.finished:raise RuntimeError('Episode ended; explicit reset required')
        e=self.sim;d=e.data
        action=np.asarray(action,dtype=float)
        if action.shape!=(29,) or not np.isfinite(action).all():raise ValueError('29 finite servo actions required')
        action=np.clip(action,-1,1)
        # Full-body learned residual from physical ready posture. Leg range
        # permits real stepping and arm range permits reaching/swinging.
        # All targets still obey original actuator and force limits.
        scale=np.r_[np.full(12,.75),np.full(3,.5),np.full(14,1.1)]
        d.ctrl[:]=np.clip(self.ready['ctrl']+scale*action,e.low,e.high)
        event=0.
        for _ in range(CONTROL_STEPS):
            e.drag();mj.mj_step(e.model,d);self.step_count+=1
            event+=self._contact()
            self.energy+=float(np.abs(d.actuator_force*d.actuator_velocity).sum())*DT
            self.max_step=max(self.max_step,float(np.linalg.norm(d.qpos[:2]-self.root_start[:2])))
            feet=d.xpos[self.foot_bodies]-self.foot_start
            self.max_foot_travel=max(self.max_foot_travel,float(np.max(np.linalg.norm(feet[:,:2],axis=1))))
            self.max_foot_lift=max(self.max_foot_lift,float(np.max(feet[:,2])))
            if d.qpos[2]<.45:break
        self.history.append(self._shuttle_relative())
        tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))))
        valid=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and not any(w.number for w in d.warning))
        fallen=d.qpos[2]<.45 or tilt>1.2 or not valid
        truncated=self.step_count>=STEPS
        self.finished=bool(fallen or truncated)
        score=bool(self.active and not self.net_hit and self.clearance is not None and self.clearance>0 and self.landing is not None and .02<=self.landing[0]<=6.7-CLEARANCE_RADIUS and abs(self.landing[1])<=2.59-CLEARANCE_RADIUS)
        recovered=bool(not fallen and d.qpos[2]>=.72 and tilt<=.16 and np.linalg.norm(d.qvel[:6])<=.15 and len(self.pads)>=6)
        # Dense upright/controlled movement, action magnitude/slew and
        # proximity (only before first strike); sparse physical transitions.
        stability=.025*max(0.,1-tilt/.5) + .008*min(1.,len(self.pads)/4)
        penalty=.001*float(np.mean(action**2))+.002*float(np.mean((action-self.action)**2))
        proximity=0. if self.hit else .003*max(0.,1-np.linalg.norm(self.pos_prev-self.racket_prev)/2)
        if self.stage in ('stance','footwork'):event=0.;proximity=0.
        if self.stage=='footwork':
            distance=float(np.linalg.norm(self.target[:2]-d.qpos[:2]))
            event+=2*(self.prior_distance-distance)
            self.prior_distance=distance
            if self.finished and recovered and distance<.05:event+=2.
        reward=event+stability+proximity-penalty
        if self.finished:reward+=(-8. if fallen else (2. if recovered else -2.))+(8. if score and self.stage in ('strike','return') else 0.)
        self.action=action.copy()
        return self._obs(),float(reward),bool(fallen),bool(truncated),{
            'stage':self.stage,'score':score,'hit':self.hit,'active':self.active,'net_hit':self.net_hit,
            'clearance':self.clearance,'landing':None if self.landing is None else self.landing.tolist(),
            'recovered':recovered,'foot_pads':len(self.pads),'root_travel_m':self.max_step,'energy_j':self.energy,
            'foot_travel_m':self.max_foot_travel,'foot_lift_m':self.max_foot_lift,'time':self.step_count*DT,'fallen':bool(fallen),'valid':valid}
