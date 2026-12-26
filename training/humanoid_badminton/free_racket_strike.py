"""Separate physical shuttle-contact research from a measured moving free grasp.

A real articulated finger grasp first moves and recovers in the actual
grip simulation. A cold skill reset retains that measured full robot/racket
state and introduces a new incoming 5g shuttle. During the attempt the
racket is still a free body (no weld); only original force-limited motors,
gravity, actual contact and shuttle aerodynamics advance the system.
"""
from __future__ import annotations
import math,hashlib,json
from xml.etree import ElementTree as ET
from pathlib import Path
import numpy as np
import mujoco as mj
from .grip_probe import Grip
from .env import XML,DRAG,ANG_DRAG,PRESSURE,CLEARANCE_RADIUS,NET_TOP,cubic,z_to

DT=.005
NET_Y=1.
COURT_X=.5

def build(grip_xml,material=None):
    root=ET.fromstring(grip_xml);source=ET.parse(XML).getroot()
    root.set('model','articulated physically free held racket shuttle contact research')
    world=root.find('worldbody')
    net=next(b for b in source.iter('body') if b.get('name')=='sports_net')
    net.set('pos',f'{COURT_X} {NET_Y} 0');net.set('quat','0.7071067811865476 0 0 0.7071067811865475')
    # Unlike the stationary benchmark, free racket and player must actually
    # collide with the physical net. Net touch is a legal gate, not a
    # visualization-only line or missing contact mask.
    for geom in net.findall('geom'):geom.set('conaffinity','5')
    shuttle=next(b for b in source.iter('body') if b.get('name')=='sports_shuttle')
    world.append(net);world.append(shuttle)
    root.find('asset').append(next(x for x in source.find('asset') if x.get('name')=='shuttle_feather_envelope'))
    floor=next(x for x in world if x.tag=='geom' and x.get('name')=='floor');floor.set('size','3.1 6.8 .05')
    # Actual shuttle/racket contact plus floor contact; source hand/robot
    # collision pairs remain unchanged.
    floor.set('conaffinity','7')
    if material is not None:
        c=material['selectedPhysicalSettings'];root.find('option').set('timestep',str(c['physicsDt']))
        for name in ('shuttle_cork','shuttle_skirt'):
            ET.SubElement(root.find('contact'),'pair',geom1='racket_face',geom2=name,condim='3',solref=f"{c['contactTimeConstant']} {c['contactDampingRatio']}",solimp=' '.join(map(str,c['solimp'])),friction=' '.join(map(str,c['pairFriction'])))
    for key in root.findall('keyframe/key'):key.set('qpos',key.get('qpos')+' .9 2.8 2.25 1 0 0 0')
    return ET.tostring(root,encoding='unicode')

class FreeStrike:
    def __init__(self,grip,material_report=None):
        self.g=grip;self.material=None;self.material_sha=None
        if material_report is not None:
            path=Path(material_report);self.material=json.loads(path.read_text());self.material_sha=hashlib.sha256(path.read_bytes()).hexdigest()
            if not self.material.get('qualified') or not all(x['valid'] and x['COR'] is not None and .28<=x['COR']<=.65 for x in self.material['independentDrops']):raise ValueError('Independent material rebound gate failed')
        self.xml=build(grip.xml,self.material);self.m=mj.MjModel.from_xml_string(self.xml);self.d=mj.MjData(self.m)
        m=self.m;a=grip.a
        assert (m.nq,m.nv,m.nu)==(64,61,43) and not m.neq
        self.dt=float(m.opt.timestep);self.substeps=round(.02/self.dt)
        assert abs(self.dt*self.substeps-.02)<1e-8
        self.q=np.array([m.joint(n).qposadr[0] for n in a.names]);self.v=np.array([m.joint(n).dofadr[0] for n in a.names]);self.act=np.array([m.actuator(n).id for n in a.names])
        self.fingers={n:m.actuator(n).id for n in grip.finger}
        self.racket=m.body('sports_racket').id;self.shuttle=m.body('sports_shuttle').id;self.wrist=m.body('right_wrist_yaw_link').id
        self.handle=m.geom('racket_handle').id;self.racket_geoms={i for i in range(m.ngeom) if m.geom_bodyid[i]==self.racket}
        self.hand={i:m.geom(i).name for i in range(m.ngeom) if m.geom(i).name.startswith('right_articulated_palm') or m.geom(i).name.startswith('right_hand_')}
        self.hits={m.geom('racket_face').id,*[m.geom(f'racket_rim_{i}').id for i in range(24)]}
        self.shuttle_geoms={m.geom(n).id for n in ('shuttle_cork','shuttle_skirt')};self.net={m.geom(n).id for n in ('net','net_post_left','net_post_right')}
        self.floor=m.geom('floor').id;self.center=m.site('racket_center').id;self.normal=m.site('racket_normal_tip').id
        j=m.joint('sports_shuttle_free');self.sq=int(j.qposadr[0]);self.sv=int(j.dofadr[0])
        assert self.sq==57 and self.sv==55
        self.wrist_yaw=m.actuator('right_wrist_yaw_joint').id;self.wrist_roll=m.actuator('right_wrist_roll_joint').id
        self.wrist_pitch=m.actuator('right_wrist_pitch_joint').id
        self.elbow=m.actuator('right_elbow_joint').id
        self.shoulder=m.actuator('right_shoulder_pitch_joint').id;self.shoulder_roll=m.actuator('right_shoulder_roll_joint').id;self.shoulder_yaw=m.actuator('right_shoulder_yaw_joint').id
        self.left_shoulder=m.actuator('left_shoulder_pitch_joint').id;self.waist=m.actuator('waist_pitch_joint').id
        self.hips=[m.actuator(side+'_hip_pitch_joint').id for side in ('left','right')]
        self.arm_names=['right_'+x+'_joint' for x in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')]
        self.arm_act=np.array([m.actuator(n).id for n in self.arm_names]);self.arm_q=np.array([m.joint(n).qposadr[0] for n in self.arm_names])
        self.wrist_act=np.array([self.wrist_roll,self.wrist_pitch,self.wrist_yaw]);self.wrist_q=np.array([m.jnt_qposadr[m.actuator_trnid[i,0]] for i in self.wrist_act]);self.wrist_v=np.array([m.jnt_dofadr[m.actuator_trnid[i,0]] for i in self.wrist_act])
    def _rel(self):
        d=self.d;w=d.xmat[self.wrist].reshape(3,3);r=d.xmat[self.racket].reshape(3,3);p=d.xpos[self.racket]+r@np.array([.0285,0,0])
        return w.T@(p-d.xpos[self.wrist]),w.T@r
    def _drive(self,phase,prior,fingers,t,params,orientation_target=None,arm_pose_target=None,swing_profile=None):
        d=self.d;m=self.m;a=self.g.a
        phase=(phase+.02/.6)%1;R=np.empty(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3)
        obs=np.r_[d.qvel[3:6],R.T@np.array([0,0,-1]),np.zeros(3),np.zeros(2),d.qpos[self.q]-a.default,d.qvel[self.v],prior].astype(np.float32)
        prior=a(obs);d.ctrl[self.act]=a.default+a.scale*prior
        for n,i in self.fingers.items():d.ctrl[i]=fingers[n]
        yaw,roll,pitch,elbow,shoulder,delay,duration=params[:7]
        left_shoulder,waist,hip=params[7:10] if len(params)>=10 else (0.,0.,0.)
        shoulder_roll,shoulder_yaw=params[10:12] if len(params)==12 else (0.,0.)
        wind_duration,recover_start,recover_duration=(.25,.95,.75) if swing_profile is None else swing_profile
        wind=cubic(t/wind_duration);swing=cubic((t-delay)/duration);recover=1-cubic((t-recover_start)/recover_duration)
        for i,val in ((self.wrist_yaw,yaw*wind),(self.wrist_roll,roll*swing),(self.wrist_pitch,pitch*swing),(self.elbow,elbow*swing),(self.shoulder,shoulder*swing),(self.left_shoulder,left_shoulder*swing),(self.waist,waist*swing),(self.hips[0],hip*swing),(self.hips[1],hip*swing),(self.shoulder_roll,shoulder_roll*swing),(self.shoulder_yaw,shoulder_yaw*swing)):
            if val!=0:
                j=int(m.actuator_trnid[i,0]);limit=m.jnt_range[j]
                d.ctrl[i]=np.clip(d.ctrl[i]+val*recover,*limit)
        if arm_pose_target is not None:
            blend=swing*recover
            for i,target in zip(self.arm_act,arm_pose_target):
                j=int(m.actuator_trnid[i,0]);d.ctrl[i]=np.clip((1-blend)*d.ctrl[i]+blend*target,*m.jnt_range[j])
        if orientation_target is not None and t<recover_start:
            # Real measured free-racket face/handle orientation; wrist site
            # angular Jacobian maps actual joint targets, never a pose write.
            rot=d.xmat[self.racket].reshape(3,3);n=rot[:,2];axis=rot[:,0]
            desired=np.asarray(orientation_target,dtype=float);desired/=np.linalg.norm(desired)
            desired_axis=np.array([1.,0.,0.]);desired_axis-=desired*float(desired_axis@desired);desired_axis/=np.linalg.norm(desired_axis)
            J=np.zeros((3,m.nv));mj.mj_jacBody(m,d,None,J,self.wrist)
            axes=J[:,self.wrist_v].T
            A=np.vstack((np.cross(axes,n).T*1.5,np.cross(axes,axis).T))
            error=np.r_[1.5*(desired-n),desired_axis-axis]
            delta=A.T@np.linalg.solve(A@A.T+.06*np.eye(6),error)
            for i,q,x in zip(self.wrist_act,self.wrist_q,delta):
                j=int(m.actuator_trnid[i,0]);d.ctrl[i]=np.clip(d.qpos[q]+np.clip(x,-.40,.40),*m.jnt_range[j])
        return phase,prior
    def _drag(self):
        d=self.d;m=self.m;v=d.qvel[self.sv:self.sv+3].copy();f=-DRAG*np.linalg.norm(v)*v
        av=np.empty(6);mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_BODY,self.shuttle,av,0)
        offset=d.xmat[self.shuttle].reshape(3,3)@PRESSURE
        d.xfrc_applied[self.shuttle,:3]=f;d.xfrc_applied[self.shuttle,3:]=np.cross(offset,f)-ANG_DRAG*av[:3]
    def trial(self,state,serve,params,seconds=3.,orientation_target=None,arm_pose_target=None,swing_profile=None,strict_impact=False):
        if not state['gripQualified']:raise ValueError('Actual physically qualified moving grip state required')
        m=self.m;d=self.d;mj.mj_resetData(m,d)
        d.qpos[:57]=state['qpos'];d.qvel[:55]=state['qvel'];d.ctrl[:]=state['ctrl']
        d.qpos[self.sq:self.sq+3]=serve['position'];d.qpos[self.sq+3:self.sq+7]=z_to(-np.asarray(serve['velocity']))
        d.qvel[self.sv:self.sv+3]=serve['velocity'];d.qvel[self.sv+3:self.sv+6]=0
        phase=state['phase'];prior=state['prior'].copy();fingers=state['fingerTargets'].copy();mj.mj_forward(m,d)
        rel0,R0=self._rel();last=d.site_xpos[self.center].copy();prev=d.qpos[self.sq:self.sq+3].copy()
        hit=False;active=False;hit_speed=None;first_pair=None;hit_time=None;hit_position=None;incoming_net=False;incoming_clearance=None;out_net=False;robot_net=False;racket_net=False;other_shuttle=False;other_shuttle_after=False;clearance=None;landing=None;grip_cont=0;grip_long=0
        lost_floor=False;nonhand=False;drift=0.;angle=0.;tilt=0.;minroot=float(d.qpos[2]);force_fraction=0.;maxout=0.;valid=True;trace=[];max_racket_z=float(last[2]);max_upward_racket_speed=0.;max_racket_speed=0.
        impact=None;impact_episodes=0;prior_impact=False;impact_passive=False;impact_ratio=None;pre_state=None;probe=mj.MjData(m) if strict_impact else None
        def point_velocity(data,body,point):
            jac=np.zeros((3,m.nv));mj.mj_jac(m,data,jac,None,np.asarray(point),body);return jac@data.qvel
        for tick in range(round(seconds/self.dt)):
            t=tick*self.dt
            if tick%self.substeps==0:phase,prior=self._drive(phase,prior,fingers,t,params,orientation_target,arm_pose_target,swing_profile)
            if strict_impact and not hit and np.linalg.norm(d.qpos[self.sq:self.sq+3]-d.site_xpos[self.center])<.35:pre_state=(d.qpos.copy(),d.qvel.copy(),d.ctrl.copy())
            self._drag();mj.mj_step(m,d)
            p=d.qpos[self.sq:self.sq+3].copy();r=d.site_xpos[self.center].copy();racket_velocity=(r-last)/self.dt;speed=float(np.linalg.norm(racket_velocity));upward=float(racket_velocity[2]);last=r
            max_racket_z=max(max_racket_z,float(r[2]));max_upward_racket_speed=max(max_upward_racket_speed,upward);max_racket_speed=max(max_racket_speed,speed)
            grip=set();impact_touch=False
            for ct in d.contact[:d.ncon]:
                if ct.dist>0:continue
                pair={ct.geom1,ct.geom2}
                if pair&self.net and not pair&self.shuttle_geoms:
                    if pair&self.racket_geoms:racket_net=True
                    else:robot_net=True
                if pair&self.racket_geoms:
                    if self.floor in pair:lost_floor=True
                    if self.handle in pair and pair&set(self.hand):
                        name=self.hand[next(iter(pair&set(self.hand)))];grip.add('palm' if 'palm' in name else 'thumb' if 'thumb' in name else 'index' if 'index' in name else 'middle')
                    elif not pair&set(self.hand) and not pair&self.shuttle_geoms:nonhand=True
                if pair&self.shuttle_geoms:
                    if pair&self.net:
                        if hit:out_net=True
                        else:incoming_net=True
                    if not pair&self.racket_geoms and not pair&self.net and self.floor not in pair:
                        if hit:other_shuttle_after=True
                        else:other_shuttle=True
                    if pair&self.hits and pair&self.shuttle_geoms:
                        impact_touch=True
                        if strict_impact and not hit and pre_state is not None:
                            probe.qpos[:],probe.qvel[:],probe.ctrl[:]=pre_state;mj.mj_forward(m,probe)
                            point=ct.pos.copy();n=ct.frame[:3].copy()*(1 if ct.geom1 in self.hits else -1);wr=probe.xmat[self.racket].reshape(3,3).copy();ws=probe.xmat[self.shuttle].reshape(3,3).copy()
                            incoming_rel=point_velocity(probe,self.shuttle,point)-point_velocity(probe,self.racket,point)
                            impact={'normalLocal':wr.T@n,'racketLocalPoint':wr.T@(point-probe.xpos[self.racket]),'shuttleLocalPoint':ws.T@(point-probe.xpos[self.shuttle]),'incomingRelativeNormalMps':float(-incoming_rel@n),'incomingShuttleSpeedMps':float(np.linalg.norm(probe.qvel[self.sv:self.sv+3]))}
                    if not hit and pair&self.hits:
                        hit_position=p.copy();hit=True;active=bool(speed>.25 and .1<t<1.);hit_speed=speed;hit_time=float(d.time)
                        first_pair=[m.geom(ct.geom1).name,m.geom(ct.geom2).name]
                    if self.floor in pair and landing is None:landing=p[:2].tolist()
            if strict_impact:
                if impact_touch and not prior_impact:impact_episodes+=1
                if prior_impact and not impact_touch and impact is not None and impact_ratio is None:
                    probe.qpos[:]=d.qpos;probe.qvel[:]=d.qvel;probe.ctrl[:]=d.ctrl;mj.mj_forward(m,probe);wr=probe.xmat[self.racket].reshape(3,3);ws=probe.xmat[self.shuttle].reshape(3,3);n=wr@impact['normalLocal'];pr=probe.xpos[self.racket]+wr@impact['racketLocalPoint'];ps=probe.xpos[self.shuttle]+ws@impact['shuttleLocalPoint'];out_rel=point_velocity(probe,self.shuttle,ps)-point_velocity(probe,self.racket,pr);out=float(out_rel@n);inc=impact['incomingRelativeNormalMps'];impact_ratio=out/inc if inc>0 else None;impact['outgoingRelativeNormalMps']=out;impact['normalCOR']=impact_ratio;impact_passive=bool(impact_ratio is not None and 0<=impact_ratio<=1.000001 and impact['incomingShuttleSpeedMps']<=11.3)
                prior_impact=impact_touch
            rel,R=self._rel();dr=float(np.linalg.norm(rel-rel0));ag=math.acos(float(np.clip((np.trace(R0.T@R)-1)/2,-1,1)))
            drift=max(drift,dr);angle=max(angle,ag)
            if len(grip)>=2 and ('thumb' in grip or 'palm' in grip) and not lost_floor and not nonhand and dr<.04 and ag<.40:
                grip_cont+=1;grip_long=max(grip_long,grip_cont)
            else:grip_cont=0
            if not hit and incoming_clearance is None and prev[1]>NET_Y>=p[1]:
                f=(NET_Y-prev[1])/(p[1]-prev[1]);incoming_clearance=float(prev[2]+f*(p[2]-prev[2])-NET_TOP-CLEARANCE_RADIUS)
            if hit:
                maxout=max(maxout,float(d.qvel[self.sv+1]))
                if clearance is None and landing is None and prev[1]<NET_Y<=p[1]:
                    f=(NET_Y-prev[1])/(p[1]-prev[1]);clearance=float(prev[2]+f*(p[2]-prev[2])-NET_TOP-CLEARANCE_RADIUS)
            prev=p
            tilt=max(tilt,2*math.asin(min(1.,math.hypot(d.qpos[4],d.qpos[5]))))
            minroot=min(minroot,float(d.qpos[2]));force_fraction=max(force_fraction,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
            if tick%round(.05/self.dt)==0:trace.append({'t':float(d.time),'shuttle':p.tolist(),'racketCenter':r.tolist(),'racketNormal':((d.site_xpos[self.normal]-r)/.05).tolist(),'racketHandleAxis':d.xmat[self.racket].reshape(3,3)[:,0].tolist(),'racketSpeed':speed,'racketVelocity':racket_velocity.tolist(),'racketUpwardSpeed':upward,'gripGroups':sorted(grip)})
            if d.qpos[2]<.45 or not np.isfinite(d.qpos).all():valid=False;break
        valid=valid and not any(w.number for w in d.warning)
        recovered=bool(valid and d.qpos[2]>.72 and np.linalg.norm(d.qvel[:3])<.2 and tilt<.25 and force_fraction<=1.000001)
        retained=bool(not lost_floor and not nonhand and grip_long*self.dt>=1.5 and grip_cont*self.dt>=.5 and drift<.045 and angle<.4)
        legal=bool((not strict_impact or (impact_passive and impact_episodes==1 and set(first_pair or [])=={'shuttle_cork','racket_face'})) and active and retained and recovered and hit_position is not None and hit_position[1]<NET_Y-.015 and incoming_clearance is not None and incoming_clearance>0 and not incoming_net and not other_shuttle and not other_shuttle_after and not robot_net and not racket_net and not out_net and clearance is not None and clearance>0 and landing is not None and NET_Y+.02<=landing[1]<=NET_Y+6.625 and abs(landing[0]-COURT_X)<=2.515)
        return {'serve':serve,'params':list(params),'orientationTarget':orientation_target,'swingProfile':swing_profile,'armPoseTarget':None if arm_pose_target is None else list(arm_pose_target),'physicsDt':self.dt,'materialReportSha256':self.material_sha,'strictImpactEnergyGate':strict_impact,'actualImpactPassivity':impact_passive if strict_impact else None,'impactEpisodes':impact_episodes if strict_impact else None,'impactRelativeNormal':None if impact is None else {k:(v.tolist() if hasattr(v,'tolist') else v) for k,v in impact.items()},'activePhysicalRacketContact':active,'hit':hit,'firstContactPair':first_pair,'contactTime':hit_time,'contactPosition':None if hit_position is None else hit_position.tolist(),'incomingClearanceM':incoming_clearance,'otherShuttleContactBeforeStrike':other_shuttle,'otherShuttleContactAfterStrike':other_shuttle_after,'racketSpeedAtContact':hit_speed,
                'retainedGrip':retained,'recovered':recovered,'valid':valid,'legalReturn':legal,'incomingNetHit':incoming_net,'outgoingNetHit':out_net,'robotNetContact':robot_net,'racketNetContact':racket_net,'clearanceM':clearance,'landing':landing,
                'maxOutboundYMps':maxout,'longestGripSeconds':grip_long*self.dt,'finalGripSeconds':grip_cont*self.dt,'maxGripDriftM':drift,'maxGripAngleRad':angle,'racketFloorContact':lost_floor,'racketNonhandContact':nonhand,
                'maxRacketHeightM':max_racket_z,'maxUpwardRacketSpeedMps':max_upward_racket_speed,'maxRacketSpeedMps':max_racket_speed,'minRootHeight':minroot,'peakRootTiltRad':tilt,'peakActuatorForceFraction':force_fraction,'trace':trace}
