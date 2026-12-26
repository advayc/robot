"""Research-only residual curriculum on the exact licensed Unitree 98→29 actor.

The published standing 2ms return is a different model. This environment
preserves the official locomotion actor's 5ms physical timestep, 20ms policy
ABI, trained PD gains and joint/force limits. Adds sports-specific physical
equipment and the same aerodynamic force; no model weights copied here.
Zero residual is the original external actor, not our newly trained skill.
"""
from __future__ import annotations
from pathlib import Path
import hashlib,json,math
import xml.etree.ElementTree as ET
import numpy as np
import mujoco as mj
import onnx
from .env import XML,DRAG,ANG_DRAG,PRESSURE,CLEARANCE_RADIUS,NET_TOP,z_to
from .teacher import features,intercept,make_context

ROOT=Path(__file__).resolve().parents[2]
DEFAULT_ASSETS=ROOT/'public/policies/unitree-g1'
MODEL_SHA='e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f'
ACTOR_SHA='2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28'
DT=.005
POLICY_DT=.02
STAGES=('stance','footwork','ready','strike')
CONTROL_ABI='v3-walk-settle-arm-curriculum'

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()

def sports_model(assets):
    assets=Path(assets)
    if sha(assets/'physics.xml')!=MODEL_SHA or sha(assets/'velocity.onnx')!=ACTOR_SHA:
        raise ValueError('Exact pinned licensed Unitree model and actor required')
    m=ET.parse(assets/'physics.xml').getroot();s=ET.parse(XML).getroot()
    m.set('model','Original Unitree 50Hz velocity actor with badminton equipment research')
    m.find('option').set('gravity','0 0 -9.81')
    def body(root,name):return next(x for x in root.iter('body') if x.get('name')==name)
    body(m,'pelvis').set('pos','-2.15 0 .79')
    world=m.find('worldbody')
    floor=next(x for x in world if x.tag=='geom' and x.get('name')=='floor')
    floor.set('size','6.8 3.1 .05');floor.set('rgba','.16 .48 .38 1')
    # Allow the physical racket to contact the floor in this curriculum
    # variant, unlike a visual-only tool. Preserve robot/shuttle collisions.
    floor.set('conaffinity','3')
    body(m,'right_wrist_yaw_link').append(body(s,'sports_racket'))
    world.append(body(s,'sports_net'));world.append(body(s,'sports_shuttle'))
    for name in ('racket_flat_stringbed','shuttle_feather_envelope'):
        m.find('asset').append(next(x for x in s.find('asset') if x.get('name')==name))
    for key in m.findall('keyframe/key'):
        q=key.get('qpos').split();q[0]='-2.15';key.set('qpos',' '.join(q)+' 1.8 0 3.4 1 0 0 0')
    return ET.tostring(m,encoding='unicode')

class OfficialActor:
    def __init__(self,assets=DEFAULT_ASSETS):
        p=Path(assets)/'velocity.onnx'
        if sha(p)!=ACTOR_SHA:raise ValueError('Unauthorized or unknown actor')
        graph=onnx.load(p);meta={x.key:x.value for x in graph.metadata_props}
        self.names=meta['joint_names'].split(',')
        self.default=np.array(meta['default_joint_pos'].split(','),dtype=np.float32)
        self.scale=np.array(meta['action_scale'].split(','),dtype=np.float32)
        self.weights={i.name:onnx.numpy_helper.to_array(i) for i in graph.graph.initializer}
        self.kp=np.array(meta['joint_stiffness'].split(','),dtype=float)
        self.kd=np.array(meta['joint_damping'].split(','),dtype=float)
        assert len(self.names)==29
    def __call__(self,obs):
        x=(np.asarray(obs,dtype=np.float32)-self.weights['obs_normalizer._mean'])/self.weights['onnx::Div_24']
        for n in (0,2,4,6):
            x=x@self.weights[f'mlp.{n}.weight'].T+self.weights[f'mlp.{n}.bias']
            if n<6:x=np.where(x>0,x,np.expm1(np.minimum(0,x)))
        return x.reshape(29)

class OfficialResidualEnv:
    """150-dim observation, 29 bounded residuals on exact external base actor."""
    observation_size=150
    action_size=29
    def __init__(self,assets=DEFAULT_ASSETS,stage='footwork',seed=2027,ready_fraction=.25):
        if stage not in STAGES:raise ValueError('Unknown stage')
        self.actor=OfficialActor(assets);self.stage=stage;self.rng=np.random.default_rng(seed)
        self.xml=sports_model(assets);self.model=mj.MjModel.from_xml_string(self.xml);self.data=mj.MjData(self.model);self.pose_scratch=mj.MjData(self.model)
        m=self.model;a=self.actor
        if (m.nq,m.nv,m.nu)!=(43,41,29) or m.neq or abs(m.opt.timestep-DT)>1e-9:
            raise ValueError('Official model dimensions/timing changed')
        self.qadr=np.array([m.joint(n).qposadr[0] for n in a.names]);self.vadr=np.array([m.joint(n).dofadr[0] for n in a.names])
        self.trn=np.array([a.names.index(m.joint(int(m.actuator_trnid[i,0])).name) for i in range(m.nu)])
        for i,j in enumerate(self.trn):
            if abs(m.actuator_gainprm[i,0]-a.kp[j])>.002 or abs(m.actuator_biasprm[i,2]+a.kd[j])>.002:
                raise ValueError('Trained actor PD gains changed')
        if not np.all(m.actuator_forcelimited):raise ValueError('Original force limits required')
        self.low=np.array([m.joint(n).range[0] for n in a.names]);self.high=np.array([m.joint(n).range[1] for n in a.names])
        self.shuttle=m.body('sports_shuttle').id
        assert abs(m.body_mass[self.shuttle]-.005)<1e-9
        self.floor=m.geom('floor').id
        self.racket=m.site('racket_center').id;self.normal=m.site('racket_normal_tip').id
        self.shuttle_geoms={m.geom(n).id for n in ('shuttle_cork','shuttle_skirt')}
        self.racket_geoms={m.geom('racket_face').id,*[m.geom(f'racket_rim_{i}').id for i in range(24)]}
        self.net={m.geom(n).id for n in ('net','net_post_left','net_post_right')}
        self.foot_geoms=[{m.geom(f'{s}_foot{i}_collision').id for i in range(1,8)} for s in ('left','right')]
        self.right=np.array([a.names.index('right_'+x+'_joint') for x in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')])
        self.left=np.array([a.names.index('left_'+x+'_joint') for x in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')])
        if not 0<ready_fraction<=1.:raise ValueError('Explicit bounded readiness fraction')
        self.ready_fraction=float(ready_fraction)
        full=np.array([-2.3,0,.75,1.5,-1.5,1.5,0])
        self.right_goal=self.actor.default[self.right]*(1-ready_fraction)+full*ready_fraction
        self.strength=np.r_[np.full(12,.35),np.full(3,.25),np.full(14,.65)]
        self.strength[self.right]=[2.8,1.3,1.4,1.4,1.6,1.6,1.2]
        self.ended=True
    def _rot(self):
        R=np.empty(9);mj.mju_quat2Mat(R,self.data.qpos[3:7]);return R.reshape(3,3)
    def _target_command(self):
        d=self.data
        if self.override is not None:return self.override
        if self.stage=='stance' or (self.stage=='strike' and self.hit):return np.zeros(3,np.float32)
        if self.stage=='strike':
            _,pred,_=intercept(d.qpos[36:39],d.qvel[35:38])
            # Actual prediction from currently measured flight; court movement
            # target stays bounded and robot must physically walk to it.
            self.target[:2]=np.clip([pred[0]-.18,pred[1]+.3],[-3.,-.8],[-1.55,.8])
        delta=self.target[:2]-d.qpos[:2]
        world=np.r_[np.clip(delta*1.4,-.38,.38),0.]
        R=self._rot();local=R.T@world
        yaw=0.
        if self.stage=='ready':
            # First move under the exact source actor, settle, and only then
            # raise a small fractional arm posture. No velocity teleport.
            if d.time>=4.:local[:2]=0.
        return np.array([local[0],local[1],yaw],np.float32)
    def _base_obs(self,cmd,phase=None):
        p=self.phase if phase is None else phase
        gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [math.sin(2*math.pi*p),math.cos(2*math.pi*p)]
        d=self.data;a=self.actor
        return np.r_[d.qvel[3:6],self._rot().T@np.array([0,0,-1]),cmd,gp,d.qpos[self.qadr]-a.default,d.qvel[self.vadr],self.last_raw].astype(np.float32)
    def _obs(self):
        d=self.data;R=self._rot();cmd=self._target_command()
        onehot=np.array([self.stage==s for s in STAGES],dtype=float)
        flight=features(d.qpos[36:39],d.qvel[35:38],d.time) if self.stage=='strike' else np.array([min(d.time/8.,1.),self.ready_fraction,0,0,0,0,0,0])
        o=np.r_[self._base_obs(cmd),self.last_residual,flight,
                R.T@(d.site_xpos[self.racket]-d.qpos[:3]),R.T@((d.site_xpos[self.normal]-d.site_xpos[self.racket])/.05),
                R.T@(self.target-d.qpos[:3]),self.contacts,onehot].astype(np.float32)
        # In the unloaded-shuttle stages the aerodynamic predictor may look
        # past floor landing; it is an observation only, not a fake trajectory.
        assert o.shape==(self.observation_size,)
        return o
    def reset(self,seed=None,*,command=None,serve=None):
        if seed is not None:self.rng=np.random.default_rng(seed)
        d=self.data;m=self.model;mj.mj_resetDataKeyframe(m,d,0)
        self.override=None if command is None else np.asarray(command,dtype=np.float32)
        if self.override is not None and (self.override.shape!=(3,) or not np.isfinite(self.override).all() or np.linalg.norm(self.override)>1.0):
            raise ValueError('Explicit bounded test command')
        if self.stage=='strike':
            c=make_context(self.rng,0,'official-strike','medium') if serve is None else serve
            d.qpos[36:39]=c['position'];d.qvel[35:38]=c['velocity'];d.qpos[39:43]=z_to(-np.asarray(c['velocity']))
        else:
            # Unloaded footwork compatibility; the shuttle is physically free
            # in the opposite court. No mid-episode relocation or respawn.
            d.qpos[36:39]=[5.,2.,3.];d.qvel[35:41]=0.
        mj.mj_forward(m,d)
        self.phase=0.;self.last_raw=np.zeros(29,np.float32);self.last_residual=np.zeros(29,np.float32)
        self.target=d.qpos[:3].copy()
        if self.stage in ('footwork','ready'):self.target[:2]+=self.rng.uniform(-.5,.5,size=2)
        self.start_root=d.qpos[:3].copy();self.contacts=[False,False];self.swings=[0,0]
        self.hit=False;self.active=False;self.net_hit=False;self.clearance=None;self.landing=None
        self.prev_p=d.qpos[36:39].copy();self.prev_r=d.site_xpos[self.racket].copy()
        self.ticks=0;self.ended=False;self.max_tilt=0.;self.min_height=d.qpos[2];self.energy=0.;self.free_samples=0;self.max_free_error=0.
        self._contacts()
        return self._obs(),{'stage':self.stage}
    def _drag(self):
        d=self.data;m=self.model;v=d.qvel[35:38].copy()
        f=-DRAG*np.linalg.norm(v)*v;av=np.zeros(6)
        mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_BODY,self.shuttle,av,0)
        offset=d.xmat[self.shuttle].reshape(3,3)@PRESSURE
        d.xfrc_applied[self.shuttle,:3]=f
        d.xfrc_applied[self.shuttle,3:]=np.cross(offset,f)-ANG_DRAG*av[:3]
        return v,f
    def _contacts(self):
        d=self.data;contact=[False,False];touch=False;reward=0.
        p=d.qpos[36:39].copy();r=d.site_xpos[self.racket].copy()
        racket_speed=float(np.linalg.norm(r-self.prev_r)/DT)
        for c in d.contact[:d.ncon]:
            if c.dist>0:continue
            pair={c.geom1,c.geom2}
            if self.floor in pair:
                for i,s in enumerate(self.foot_geoms):
                    if pair&s:contact[i]=True
            if pair&self.shuttle_geoms:
                touch=True
                if not self.hit and pair&self.racket_geoms:
                    self.hit=True;self.active=racket_speed>.3;reward+=3. if self.active else -.5
                if self.hit and pair&self.net and not self.net_hit:self.net_hit=True;reward-=2.
                if self.floor in pair and self.landing is None:self.landing=p[:2].copy()
        for i in range(2):
            if self.contacts[i] and not contact[i] and contact[1-i]:self.swings[i]+=1
        self.contacts=contact
        if self.hit and self.clearance is None and self.prev_p[0]<0<=p[0]:
            a=-self.prev_p[0]/(p[0]-self.prev_p[0]);self.clearance=float(self.prev_p[2]+a*(p[2]-self.prev_p[2])-NET_TOP-CLEARANCE_RADIUS)
            reward+=2. if self.clearance>0 else -1.
        self.prev_p=p;self.prev_r=r
        return touch,reward
    def step(self,action):
        if self.ended:raise RuntimeError('Explicit reset required; no auto-respawn')
        a=np.asarray(action,dtype=float)
        if a.shape!=(29,) or not np.isfinite(a).all():raise ValueError('29 finite residuals')
        a=np.clip(a,-1,1);d=self.data;m=self.model
        cmd=self._target_command();self.phase=(self.phase+POLICY_DT/.6)%1
        raw=self.actor(self._base_obs(cmd));target=self.actor.default+self.actor.scale*raw
        self.last_raw=raw.copy()
        # Preserve exact original zero residual output. Nonzero control adds
        # bounded residuals and original joint-range clamp to modified targets.
        # Permit intentional learned right-arm elevation, still bounded by
        # original force/position constraints. Zero residual remains exact.
        applied=np.where(a==0,target,np.clip(target+self.strength*a,self.low,self.high))
        d.ctrl[:]=applied[self.trn]
        reward=0.
        for _ in range(4):
            v,f=self._drag();mj.mj_step(m,d);self.ticks+=1
            touch,event=self._contacts();reward+=event if self.stage=='strike' else 0.
            if not touch:
                self.free_samples+=1
                error=np.linalg.norm((d.qvel[35:38]-v)/DT-(m.opt.gravity+f/.005));self.max_free_error=max(self.max_free_error,float(error))
            self.energy+=float(np.abs(d.actuator_force*d.actuator_velocity).sum())*DT
        tilt=2*math.asin(min(1.,math.hypot(d.qpos[4],d.qpos[5])))
        self.max_tilt=max(self.max_tilt,tilt);self.min_height=min(self.min_height,float(d.qpos[2]))
        good=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and not any(w.number for w in d.warning))
        fell=not good or d.qpos[2]<.45 or tilt>1.
        outside=abs(d.qpos[1])>2.9 or abs(d.qpos[0])>6.5
        trunc=self.ticks>=1600 if self.stage!='strike' else self.ticks>=920
        self.ended=bool(fell or outside or trunc)
        score=bool(good and self.active and not self.net_hit and self.clearance is not None and self.clearance>0 and self.landing is not None and .02<=self.landing[0]<=6.7-CLEARANCE_RADIUS and abs(self.landing[1])<=2.59-CLEARANCE_RADIUS)
        recovered=bool(good and not fell and not outside and d.qpos[2]>.72 and tilt<.16 and np.linalg.norm(d.qvel[:6])<.2 and any(self.contacts))
        local=self._rot().T@d.qvel[:3]
        tracking=float(np.exp(-4*np.sum((local[:2]-cmd[:2])**2)-2*(d.qvel[5]-cmd[2])**2))
        reward += .04*tracking+.02*max(0.,1-tilt/.4)-.001*float(np.mean(a*a))-.002*float(np.mean((a-self.last_residual)**2))
        arm_errors=np.abs(d.qpos[self.qadr[self.right]]-self.right_goal)
        arm_error=float(np.mean(arm_errors));racket_goal=None;racket_error=None
        if self.ended or (self.stage=='ready' and d.time>=5.5):
            # Kinematic *goal* measurement in separate scratch MjData; actual
            # simulation remains untouched, and its actual racket pose is the
            # gate. Prevent a low mean joint error from disguising poor reach.
            self.pose_scratch.qpos[:]=d.qpos
            self.pose_scratch.qpos[self.qadr[self.right]]=self.right_goal
            mj.mj_forward(m,self.pose_scratch)
            racket_goal=self.pose_scratch.site_xpos[self.racket].copy()
            racket_error=float(np.linalg.norm(d.site_xpos[self.racket]-racket_goal))
        if self.stage=='ready':
            reward+=.10*float(np.exp(-3*np.mean((d.qpos[self.qadr[self.right]]-self.right_goal)**2)))
            reward-=.06*min(2.,float(np.linalg.norm(self.target[:2]-d.qpos[:2])))
            if racket_error is not None:
                reward+=.15*float(np.exp(-8*racket_error**2))+.07*float(np.exp(-3*np.max(arm_errors)**2))
                reward-=.08*float(np.linalg.norm(d.qvel[:2]))
                if self.ended:
                    functional=bool(recovered and np.max(arm_errors)<=.35 and racket_error<=.24 and d.site_xpos[self.racket][2]>=racket_goal[2]-.15 and arm_error<=max(.06,min(.15,.6*self.ready_fraction)) and np.linalg.norm(self.target[:2]-d.qpos[:2])<=.3)
                    reward+=5. if functional else -5.
        if self.ended:reward+=(-10. if fell or outside else 0.)+(8. if score and self.stage=='strike' else 0.)
        self.last_residual=a.copy()
        info={'score':score,'hit':self.hit,'active':self.active,'net_hit':self.net_hit,'clearance':self.clearance,'landing':None if self.landing is None else self.landing.tolist(),
              'recovered':recovered,'fell':bool(fell),'outside':bool(outside),'valid':good,'time':self.ticks*DT,
              'root_displacement_m':(d.qpos[:3]-self.start_root).tolist(),'supported_swings':list(self.swings),'min_height':float(self.min_height),'max_tilt':self.max_tilt,
              'target':self.target.tolist(),'command':cmd.tolist(),'energy_j':self.energy,'free_samples':self.free_samples,'max_free_acceleration_error':self.max_free_error,
              'racket_z':float(d.site_xpos[self.racket][2]),'ready_fraction':self.ready_fraction,'arm_mean_absolute_error_rad':arm_error,
              'target_distance_m':float(np.linalg.norm(self.target[:2]-d.qpos[:2])),'arm_max_absolute_error_rad':float(np.max(arm_errors)),
              'racket_goal_z':None if racket_goal is None else float(racket_goal[2]),'racket_pose_error_m':racket_error,'heading_rad':float(math.atan2(self._rot()[1,0],self._rot()[0,0]))}
        return self._obs(),float(reward),bool(fell or outside),bool(trunc),info
