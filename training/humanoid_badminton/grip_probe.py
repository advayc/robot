"""Separate licensed articulated-hand free-racket grip research.

Source-derived actual 14 finger joints, independent force-limited motors,
original external 29-channel locomotion actor mapped by name. Racket is
a free 88 g body with physical grip/shaft/frame/face collision, never welded
or held by synthetic force. Initialization places the racket at a real
candidate palm/finger geometry; every trial then uses gravity and contacts.
"""
from __future__ import annotations
import argparse,json,hashlib,math
from pathlib import Path
from xml.etree import ElementTree as ET
import numpy as np
import mujoco as mj
from .official_residual_env import OfficialActor,DEFAULT_ASSETS
from .env import XML,cubic

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()

def build(source,license_report):
    doc=json.loads(Path(license_report).read_text())
    if sha(source)!=doc['derivedSha256']:raise ValueError('Exact independently verified articulated hand model required')
    root=ET.parse(source).getroot();sports=ET.parse(XML).getroot()
    root.set('model','G1 articulated fingers with physically free badminton racket grip research')
    world=root.find('worldbody')
    for x in list(world):
        if x.get('name')=='volleyball' or x.get('name','').startswith('net_'):world.remove(x)
    for x in list(root.find('contact')):
        if 'volleyball' in (x.get('geom1'),x.get('geom2')):root.find('contact').remove(x)
    racket=next(x for x in sports.iter('body') if x.get('name')=='sports_racket')
    racket.set('pos','4 4 .3');racket.insert(0,ET.Element('freejoint',name='racket_free'))
    for g in racket.findall('geom'):
        g.set('contype','1');g.set('conaffinity','1')
        if g.get('name')=='racket_handle':g.set('friction','1.15 .012 .002')
    world.append(racket)
    mesh=next(x for x in sports.find('asset') if x.get('name')=='racket_flat_stringbed')
    root.find('asset').append(mesh)
    for k in root.findall('keyframe/key'):
        q=k.get('qpos').split();q[-7:]=['4','4','.3','1','0','0','0'];k.set('qpos',' '.join(q))
    return ET.tostring(root,encoding='unicode')

class Grip:
    def __init__(self,source,report,assets=DEFAULT_ASSETS,model_builder=build,tool_mass=.088):
        self.xml=model_builder(source,report);self.m=mj.MjModel.from_xml_string(self.xml);self.data=mj.MjData(self.m);self.a=OfficialActor(assets)
        m=self.m
        assert (m.nq,m.nv,m.nu)==(57,55,43) and m.neq==0 and abs(m.opt.timestep-.005)<1e-9
        self.q=np.array([m.joint(n).qposadr[0] for n in self.a.names]);self.v=np.array([m.joint(n).dofadr[0] for n in self.a.names]);self.act=np.array([m.actuator(n).id for n in self.a.names])
        self.finger={m.actuator(i).name:i for i in range(m.nu) if '_hand_' in m.actuator(i).name};assert len(self.finger)==14 and not set(self.act)&set(self.finger.values())
        self.right={n:i for n,i in self.finger.items() if n.startswith('right_')}
        self.wrist=m.body('right_wrist_yaw_link').id;self.racket=m.body('sports_racket').id
        j=m.joint('racket_free');self.rq=int(j.qposadr[0]);self.rv=int(j.dofadr[0]);assert abs(m.body_mass[self.racket]-tool_mass)<1e-9
        self.hand={i:m.geom(i).name for i in range(m.ngeom) if m.geom(i).name.startswith('right_articulated_palm') or m.geom(i).name.startswith('right_hand_')}
        self.handle=m.geom('racket_handle').id;self.racket_geoms={i for i in range(m.ngeom) if m.geom_bodyid[i]==self.racket}
        self.floor=m.geom('floor').id
        self.foot_geoms=[{m.geom(f'{side}_foot{i}_collision').id for i in range(1,8)} for side in ('left','right')]
        self.arms=np.array([[self.a.names.index(side+"_"+n+"_joint") for n in ("shoulder_pitch","shoulder_roll","shoulder_yaw","elbow","wrist_roll","wrist_pitch","wrist_yaw")] for side in ("left","right")]);self.arm_target=None
    def actor(self,d,phase,prior,fingers,arm_target=None,command=None,arm_gain=1.):
        m=self.m;a=self.a
        phase=(phase+.02/.6)%1;R=np.empty(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3)
        cmd=np.zeros(3) if command is None else np.asarray(command)
        gait=[0,0] if np.linalg.norm(cmd)<.1 else [math.sin(2*math.pi*phase),math.cos(2*math.pi*phase)]
        o=np.r_[d.qvel[3:6],R.T@np.array([0,0,-1]),cmd,gait,d.qpos[self.q]-a.default,d.qvel[self.v],prior].astype(np.float32)
        assert o.shape==(98,)
        prior=a(o)
        if arm_target is not None:
            idx=self.arms;res=np.zeros(29,np.float32);res[idx]=np.clip((arm_target-a.default[idx])/a.scale[idx]-prior[idx],-2.,2.)*arm_gain;prior=prior+res
        d.ctrl[self.act]=a.default+a.scale*prior
        for name,i in self.finger.items():d.ctrl[i]=fingers[name]
        return phase,prior
    def targets(self,base,curl,thumb0=0.,distal=None,thumb1=-1.0):
        d=base.copy();distal=curl if distal is None else distal
        for n,i in self.right.items():
            if '_index_' in n or '_middle_' in n:v=distal if '_1_' in n else curl
            elif '_thumb_2_' in n:v=-distal
            elif '_thumb_0_' in n:v=thumb0
            elif '_thumb_1_' in n:v=thumb1
            else:continue
            d[n]=float(np.clip(v,*self.m.actuator_ctrlrange[i]))
        return d
    def prepare(self,curl,thumb0=0.,distal=None,thumb1=0.,arm_prep=True):
        m=self.m;d=self.data;mj.mj_resetDataKeyframe(m,d,0);phase=0.;prior=np.zeros(29,np.float32)
        fingers={n:float(d.ctrl[i]) for n,i in self.finger.items()}
        for k in range(150):
            phase,prior=self.actor(d,phase,prior,fingers)
            for _ in range(4):mj.mj_step(m,d)
        self.arm_target=None
        if arm_prep:
            arm_start=d.qpos[self.q[self.arms]].copy();arm_goal=arm_start.copy();arm_goal[:,0]=-.3;arm_goal[:,1]=[.35,-.35];arm_goal[:,2]=0;arm_goal[:,3]=.3;arm_goal[:,4:6]=0
            for k in range(250):
                w=np.array([cubic((k+1)/150),cubic((k+1-50)/150)])[:,None]
                phase,prior=self.actor(d,phase,prior,fingers,arm_start+(arm_goal-arm_start)*w)
                for _ in range(4):mj.mj_step(m,d)
            self.arm_target=arm_goal
        target=self.targets(fingers,curl,thumb0,distal,thumb1)
        for k in range(75):
            f=cubic((k+1)/50);control={n:(1-f)*x+f*target[n] for n,x in fingers.items()}
            phase,prior=self.actor(d,phase,prior,control,self.arm_target)
            for _ in range(4):mj.mj_step(m,d)
        if d.qpos[2]<.72 or np.linalg.norm(d.qvel[:3])>.2:raise RuntimeError('Physical open-hand preparation unstable')
        return (d.qpos.copy(),d.qvel.copy(),d.ctrl.copy(),phase,prior.copy(),target)
    def reset(self,snap,center,sign,angle_deg=0.,face_twist_deg=0.):
        q,v,u,phase,prior,fingers=snap;m=self.m;d=self.data
        mj.mj_resetData(m,d);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;mj.mj_forward(m,d)
        R=d.xmat[self.wrist].reshape(3,3).copy();w=d.xpos[self.wrist].copy()
        local=np.column_stack(([0.,0.,float(sign)],[1.,0.,0.],[0.,float(sign),0.]))
        ang=math.radians(float(angle_deg));ca,sa=math.cos(ang),math.sin(ang)
        perturb=np.array([[ca,0,sa],[0,1,0],[-sa,0,ca]])
        tw=math.radians(float(face_twist_deg));ct,st=math.cos(tw),math.sin(tw);twist=np.array([[1,0,0],[0,ct,-st],[0,st,ct]])
        rot=R@perturb@local@twist;quat=np.empty(4);mj.mju_mat2Quat(quat,rot.reshape(-1))
        # local grip center along actual handle midpoint, no attachment.
        d.qpos[self.rq:self.rq+3]=w+R@np.asarray(center)-rot@np.array([.0285,0,0])
        d.qpos[self.rq+3:self.rq+7]=quat;d.qvel[self.rv:self.rv+6]=0
        mj.mj_forward(m,d)
        return phase,prior.copy(),fingers.copy()
    def geometry(self,snap,center,sign,angle_deg=0.,face_twist_deg=0.):
        self.reset(snap,center,sign,angle_deg,face_twist_deg);m=self.m;d=self.data
        dist={n:float(mj.mj_geomDistance(m,d,self.handle,i,.15,None)) for i,n in self.hand.items()}
        overlaps=[(m.geom(c.geom1).name,m.geom(c.geom2).name,float(c.dist)) for c in d.contact[:d.ncon] if ({c.geom1,c.geom2}&self.racket_geoms) and c.dist<-.0015]
        palm=dist.get('right_articulated_palm',.15)
        fingers=min(v for n,v in dist.items() if 'index' in n or 'middle' in n)
        thumb=min(v for n,v in dist.items() if 'thumb' in n)
        value=abs(palm)+abs(fingers)+abs(thumb)+.2*max(palm,fingers,thumb)+2*sum(max(0.,-.0015-c[2]) for c in overlaps)
        return {'center':list(center),'sign':sign,'angleDegrees':float(angle_deg),'faceTwistDegrees':float(face_twist_deg),'distances':dist,'deepOverlap':overlaps,'score':value}
    def _handle_pose(self):
        d=self.data;Rw=d.xmat[self.wrist].reshape(3,3);Rr=d.xmat[self.racket].reshape(3,3)
        p=d.xpos[self.racket]+Rr@np.array([.0285,0,0])
        return Rw.T@(p-d.xpos[self.wrist]),Rw.T@Rr
    def trial(self,snap,center,sign,curl,thumb0=0.,distal=None,close=.14,thumb1=-1.0,angle_deg=0.,seconds=3.,min_hold=1.5,command=None,seated_gate=False,arm_release=False,face_twist_deg=0.,yaw_invariant_recovery=False):
        phase,prior,fingers=self.reset(snap,center,sign,angle_deg,face_twist_deg);m=self.m;d=self.data
        initial=self.geometry(snap,center,sign,angle_deg,face_twist_deg)
        if initial['deepOverlap']:return {'initial':initial,'qualified':False,'failure':'deep initial overlap'}
        phase,prior,fingers=self.reset(snap,center,sign,angle_deg,face_twist_deg)
        target=self.targets(fingers,curl,thumb0,distal,thumb1);rel0,R0=self._handle_pose()
        contacts={};floor=False;other=False;continuous=0;longest=0;force_peak=0.;drift=0.;angle=0.;minroot=d.qpos[2];finger_motion=0.;start={n:float(d.qpos[m.joint(n).qposadr[0]]) for n in self.right}
        valid=True;final_groups=[];touch_ticks=0;steady_rel=None;steady_R=None;steady_drift=0.;steady_angle=0.;seated_continuous=0;seated_longest=0;motor_fraction=0.;root_start=d.qpos[:3].copy();max_root_tilt=0.;roll_pitch_tilt=0.;foot_prior=[False,False];supported_swings=[0,0];supported_ticks=0;movement_start=None;movement_end=None
        for k in range(round(seconds/.005)):
            t=k*.005
            if k%4==0:
                f=cubic(t/close);control={n:(1-f)*v+f*target[n] for n,v in fingers.items()}
                cmd=command if command is not None and (2.5 if arm_release else 1.5)<=t<seconds-1.5 else None
                gain=1-cubic((t-.8)/1.3) if arm_release else 1.
                phase,prior=self.actor(d,phase,prior,control,self.arm_target,cmd,gain)
            mj.mj_step(m,d);groups=set();feet=[False,False]
            move_start=2.5 if arm_release else 1.5
            if command is not None and movement_start is None and t>=move_start:movement_start=d.qpos[:3].copy()
            if command is not None and movement_end is None and t>=seconds-1.5:movement_end=d.qpos[:3].copy()
            for i,ct in enumerate(d.contact[:d.ncon]):
                pair={ct.geom1,ct.geom2}
                if ct.dist>0:continue
                if self.floor in pair:
                    for fi,fg in enumerate(self.foot_geoms):
                        if pair&fg:feet[fi]=True
                if not pair&self.racket_geoms:continue
                if self.floor in pair:floor=True
                if self.handle in pair and pair&set(self.hand):
                    n=self.hand[next(iter(pair&set(self.hand)))];contacts[n]=contacts.get(n,0)+1
                    kind='palm' if 'palm' in n else 'thumb' if 'thumb' in n else 'index' if 'index' in n else 'middle'
                    groups.add(kind);f=np.empty(6);mj.mj_contactForce(m,d,i,f);force_peak=max(force_peak,float(np.linalg.norm(f[:3])))
                elif not pair&set(self.hand):other=True
            if command is not None and move_start<=t<seconds-1.5:
                supported_ticks+=int(any(feet))
                for fi in range(2):
                    if foot_prior[fi] and not feet[fi] and feet[1-fi]:supported_swings[fi]+=1
            foot_prior=feet
            rel,R=self._handle_pose();drift_now=float(np.linalg.norm(rel-rel0));drift=max(drift,drift_now)
            angle_now=math.acos(float(np.clip((np.trace(R0.T@R)-1)/2,-1,1)));angle=max(angle,angle_now)
            if t>=.5:
                if steady_rel is None:steady_rel=rel.copy();steady_R=R.copy()
                sd=float(np.linalg.norm(rel-steady_rel));sa=math.acos(float(np.clip((np.trace(steady_R.T@R)-1)/2,-1,1)))
                steady_drift=max(steady_drift,sd);steady_angle=max(steady_angle,sa)
                if len(groups)>=2 and ("thumb" in groups or "palm" in groups) and not floor and not other and sd<=.035 and sa<=.35 and drift_now<=.12:
                    seated_continuous+=1;seated_longest=max(seated_longest,seated_continuous)
                else:seated_continuous=0
            motor_fraction=max(motor_fraction,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
            max_root_tilt=max(max_root_tilt,2*math.acos(min(1.,abs(float(d.qpos[3])))));roll_pitch_tilt=max(roll_pitch_tilt,2*math.asin(min(1.,math.hypot(d.qpos[4],d.qpos[5]))))
            finger_motion=max(finger_motion,max(abs(d.qpos[m.joint(n).qposadr[0]]-x) for n,x in start.items()))
            minroot=min(minroot,float(d.qpos[2]))
            if len(groups)>=2 and ('thumb' in groups or 'palm' in groups) and not floor and not other and drift_now<=.045 and angle_now<=.40:
                continuous+=1;touch_ticks+=1;longest=max(longest,continuous)
            else:continuous=0
            final_groups=sorted(groups)
            if d.qpos[2]<.45 or not np.isfinite(d.qpos).all():valid=False;break
            if floor or drift_now>.2:break
        valid=valid and not any(w.number for w in d.warning)
        recovered=bool(valid and d.qpos[2]>.72 and np.linalg.norm(d.qvel[:3])<.2 and motor_fraction<=1.000001 and (roll_pitch_tilt if yaw_invariant_recovery else max_root_tilt)<.25)
        selected_longest=seated_longest if seated_gate else longest
        selected_final=seated_continuous if seated_gate else continuous
        physical_hold=bool(valid and recovered and not floor and not other and selected_longest*.005>=min_hold and selected_final*.005>=.5 and steady_drift<=.035 and steady_angle<=.35)
        qualified=bool(physical_hold and finger_motion>.05)
        self.last_measured_state={'qpos':d.qpos.copy(),'qvel':d.qvel.copy(),'ctrl':d.ctrl.copy(),'phase':phase,'prior':prior.copy(),'fingerTargets':target.copy(),'gripQualified':qualified,'physicalTime':float(d.time)}
        motion_delta=None if movement_start is None or movement_end is None else (movement_end-movement_start).tolist()
        return {'initial':initial,'qualified':qualified,'physicalHold':physical_hold,'valid':valid,'recovered':recovered,'curl':curl,'thumb0':thumb0,'thumb1':thumb1,'distal':distal,'close':close,
                'contactTicks':contacts,'maxContactForceN':force_peak,'floorContact':floor,'nonhandContact':other,'longestHoldSeconds':selected_longest*.005,'finalHoldSeconds':selected_final*.005,'longestInitialReferenceHoldSeconds':longest*.005,'longestSeatedHoldSeconds':seated_longest*.005,'finalSeatedHoldSeconds':seated_continuous*.005,'seatedGate':seated_gate,
                'maxRelativeDriftM':drift,'maxRelativeAngleRad':angle,'steadyRelativeDriftM':steady_drift,'steadyRelativeAngleRad':steady_angle,'peakActuatorForceFraction':motor_fraction,'maxRootTiltRad':max_root_tilt,'maxRootOrientationRad':max_root_tilt,'actualMaxRollPitchTiltRad':roll_pitch_tilt,'rootDisplacementM':(d.qpos[:3]-root_start).tolist(),'command':None if command is None else list(command),'armRelease':arm_release,'movementDisplacementM':motion_delta,'movementSupportedSwings':supported_swings,'movementSupportTicks':supported_ticks,'actualFingerMotionRad':finger_motion,'minRootHeightM':minroot,'physicalTimeSeconds':float(d.time),'finalContactGroups':final_groups}
