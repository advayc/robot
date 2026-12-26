"""Actual physical table-tennis return from a measured moving free-paddle grip.

A single staged inbound feed, not a service claim or rally. Strict inbound net,
exact own-side tabletop bounce before actual paddle contact, actual outbound
net crossing and opposite-side top-table landing. No physics-state writes after
cold reset and no constraints. Pose and controls are measured/force-limited.
"""
from __future__ import annotations
import math,hashlib,json
from pathlib import Path
from xml.etree import ElementTree as E
import numpy as np,mujoco as mj
from .physics import *
from training.humanoid_badminton.free_racket_strike import FreeStrike

class TableReturn(FreeStrike):
 def __init__(self,grip,material,paddle_material=None,allow_regulation_only_pilot=False):
  self.g=grip;doc=json.loads(Path(material).read_text());self.material=doc;self.material_sha=hashlib.sha256(Path(material).read_bytes()).hexdigest();self.paddle_material_sha=None
  if not doc['qualified'] or not all(.23<=d['bounceHeight']<=.26 and d['valid'] for d in doc['independentDrops']):raise ValueError('Regulation bounce gate failed')
  self.energy_calibrated=bool(doc.get('independentEnergyStress') and all(r['valid'] and r['COR'] is not None and 0<r['COR']<=1.000001 and r['bounceHeight']<=r['dropHeight']+1e-6 and r['maxPenetration']<.012 for r in doc['independentEnergyStress']))
  if not self.energy_calibrated and not allow_regulation_only_pilot:raise ValueError('Broader table energy-conservation gate failed or unavailable; historical numerical pilot only')
  root=E.fromstring(grip.xml);root.set('model','G1 physical free paddle table tennis research');root.find('option').set('timestep',str(doc['material']['physicsDt']));world=root.find('worldbody');add_table(world);add_ball(world)
  for k in root.findall('keyframe/key'):k.set('qpos',k.get('qpos')+' 0 3.3 1.3 1 0 0 0')
  floor=next(x for x in world if x.get('name')=='floor');floor.set('size','4 5 .05');floor.set('conaffinity','7')
  con=root.find('contact');tm=doc['material'];table_ref=f"{-tm['directStiffness']} {-tm['directDamping']}" if 'directStiffness' in tm else f"{tm['timeConstant']} {tm['damping']}";E.SubElement(con,'pair',geom1='tabletop',geom2='table_tennis_ball',solref=table_ref,solimp='.96 .99 .002',condim='3',friction='.18 .18 .006 .001 .001')
  # Paddle collision is also physical. Its preliminary fixed damped material
  # has no boost or velocity command; calibration of rubber speed/spin follows.
  paddle_ref='.005 .3'
  if paddle_material is not None:
   from .calibrate_paddle import gate
   pp=Path(paddle_material);pd=json.loads(pp.read_text());self.paddle_material_sha=hashlib.sha256(pp.read_bytes()).hexdigest()
   if not pd['qualified'] or not all(map(gate,pd['independent'])) or pd['material']['physicsDt']!=doc['material']['physicsDt']:raise ValueError('Independent paddle material gate or matching physics timestep failed')
   pm=pd['material'];paddle_ref=f"{-pm['directStiffness']} {-pm['directDamping']}"
  for face in ('paddle_red','paddle_black'):E.SubElement(con,'pair',geom1=face,geom2='table_tennis_ball',solref=paddle_ref,solimp='.96 .99 .002',condim='3',friction='.5 .5 .01 .001 .001')
  self.xml=E.tostring(root,encoding='unicode');self.m=mj.MjModel.from_xml_string(self.xml);self.d=mj.MjData(self.m);m=self.m;a=grip.a
  assert (m.nq,m.nv,m.nu)==(64,61,43) and not m.neq;self.dt=float(m.opt.timestep);self.substeps=round(.02/self.dt)
  self.q=np.array([m.joint(n).qposadr[0] for n in a.names]);self.v=np.array([m.joint(n).dofadr[0] for n in a.names]);self.act=np.array([m.actuator(n).id for n in a.names]);self.fingers={n:m.actuator(n).id for n in grip.finger}
  self.racket=m.body('sports_racket').id;self.ball=m.body('sports_ball').id;self.wrist=m.body('right_wrist_yaw_link').id;self.handle=m.geom('racket_handle').id
  self.racket_geoms={i for i in range(m.ngeom) if m.geom_bodyid[i]==self.racket};self.hand={i:m.geom(i).name for i in range(m.ngeom) if m.geom(i).name.startswith('right_articulated_palm') or m.geom(i).name.startswith('right_hand_')}
  self.hits={m.geom(n).id for n in ('paddle_red','paddle_black')};self.ball_geom=m.geom('table_tennis_ball').id;self.table=m.geom('tabletop').id;self.net={m.geom(n).id for n in ('table_net','table_net_post_0','table_net_post_1')};self.equipment={self.table,*self.net,*[m.geom('table_leg_'+str(i)).id for i in range(4)]}
  self.floor=m.geom('floor').id;self.center=m.site('racket_center').id;self.normal=m.site('racket_normal_tip').id;j=m.joint('sports_ball_free');self.sq=int(j.qposadr[0]);self.sv=int(j.dofadr[0]);assert self.sq==57 and self.sv==55
  self.wrist_yaw=m.actuator('right_wrist_yaw_joint').id;self.wrist_roll=m.actuator('right_wrist_roll_joint').id;self.wrist_pitch=m.actuator('right_wrist_pitch_joint').id;self.elbow=m.actuator('right_elbow_joint').id;self.shoulder=m.actuator('right_shoulder_pitch_joint').id;self.shoulder_roll=m.actuator('right_shoulder_roll_joint').id;self.shoulder_yaw=m.actuator('right_shoulder_yaw_joint').id;self.left_shoulder=m.actuator('left_shoulder_pitch_joint').id;self.waist=m.actuator('waist_pitch_joint').id;self.hips=[m.actuator(side+'_hip_pitch_joint').id for side in ('left','right')]
  self.arm_names=['right_'+x+'_joint' for x in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')];self.arm_act=np.array([m.actuator(n).id for n in self.arm_names]);self.arm_q=np.array([m.joint(n).qposadr[0] for n in self.arm_names]);self.wrist_act=np.array([self.wrist_roll,self.wrist_pitch,self.wrist_yaw]);self.wrist_q=np.array([m.jnt_qposadr[m.actuator_trnid[i,0]] for i in self.wrist_act]);self.wrist_v=np.array([m.jnt_dofadr[m.actuator_trnid[i,0]] for i in self.wrist_act])
 def trial(self,state,feed,params,seconds=3.,orientation_target=None,arm_pose_target=None):
  if not state['gripQualified']:raise ValueError('Measured qualified free paddle grip required')
  m=self.m;d=self.d;mj.mj_resetData(m,d);d.qpos[:57]=state['qpos'];d.qvel[:55]=state['qvel'];d.ctrl[:]=state['ctrl'];d.qpos[self.sq:self.sq+3]=feed['position'];d.qpos[self.sq+3:self.sq+7]=[1,0,0,0];d.qvel[self.sv:self.sv+3]=feed['velocity'];d.qvel[self.sv+3:self.sv+6]=0
  phase=state['phase'];prior=state['prior'].copy();fingers=state['fingerTargets'].copy();mj.mj_forward(m,d);rel0,R0=self._rel();prev=d.qpos[self.sq:self.sq+3].copy();last=d.site_xpos[self.center].copy()
  incoming=None;outgoing=None;in_bounce=[];out_bounce=[];hit=False;hit_active=False;hit_time=None;hit_pos=None;hit_pair=None;hit_speed=None;hit_episodes=0;prior_paddle=False;prior_table=False;net_hit=False;illegal_ball_contact=False;equipment_touch=False;lost_floor=False;nonhand=False;grip_long=0;grip_cont=0;drift=0.;angle=0.;tilt=0.;force=0.;valid=True;trace=[];max_out=0.;landing=False;table_rebounds=[];bounce_pre=None
  for tick in range(round(seconds/self.dt)):
   t=tick*self.dt
   if tick%self.substeps==0:phase,prior=self._drive(phase,prior,fingers,t,params,orientation_target,arm_pose_target)
   pre_vz=float(d.qvel[self.sv+2]);drag(m,d,self.ball,self.sv);mj.mj_step(m,d);p=d.qpos[self.sq:self.sq+3].copy();r=d.site_xpos[self.center].copy();rv=(r-last)/self.dt;speed=float(np.linalg.norm(rv));last=r;groups=set();paddle_contact=False;table_contact=False
   for ct in d.contact[:d.ncon]:
    if ct.dist>0:continue
    pair={ct.geom1,ct.geom2}
    if self.ball_geom in pair:
     if pair&self.net:net_hit=True
     elif self.table in pair:
      if abs(ct.frame[2])>.8 and p[2]>=TABLE_Z-.005 and abs(p[0])<=TABLE_WIDTH/2+.02 and NEAR-.02<=p[1]<=FAR+.02:
       table_contact=True
       if not prior_table:
        bounce_pre=-pre_vz
        (out_bounce if hit else in_bounce).append({'t':float(d.time),'position':p.tolist()})
      else:illegal_ball_contact=True
     elif pair&self.hits:paddle_contact=True
     elif self.floor in pair:landing=True
     else:illegal_ball_contact=True
    elif pair&self.equipment:equipment_touch=True
    if pair&self.racket_geoms:
     if self.floor in pair:lost_floor=True
     if self.handle in pair and pair&set(self.hand):
      name=self.hand[next(iter(pair&set(self.hand)))];groups.add('palm' if 'palm' in name else 'thumb' if 'thumb' in name else 'index' if 'index' in name else 'middle')
     elif not pair&set(self.hand) and self.ball_geom not in pair:nonhand=True
   if paddle_contact and not prior_paddle:
    hit_episodes+=1
    if not hit:
     hit=True;hit_active=bool(speed>.25 and .1<t<1.);hit_time=float(d.time);hit_pos=p.copy();hit_speed=speed;hit_pair='paddle face'
   if prior_table and not table_contact and bounce_pre is not None:
    post=float(d.qvel[self.sv+2]);table_rebounds.append({'incidentVz':bounce_pre,'reboundVz':post,'COR':post/bounce_pre if bounce_pre>0 else None});bounce_pre=None
   prior_paddle=paddle_contact;prior_table=table_contact
   if not hit and incoming is None and prev[1]>TABLE_CENTER>=p[1]:
    f=(TABLE_CENTER-prev[1])/(p[1]-prev[1]);incoming=float(prev[2]+f*(p[2]-prev[2])-NET_Z-BALL_RADIUS)
   if hit and not out_bounce and not landing and outgoing is None and prev[1]<TABLE_CENTER<=p[1]:
    f=(TABLE_CENTER-prev[1])/(p[1]-prev[1]);outgoing=float(prev[2]+f*(p[2]-prev[2])-NET_Z-BALL_RADIUS)
   if hit:max_out=max(max_out,float(d.qvel[self.sv+1]))
   prev=p;rel,R=self._rel();dr=float(np.linalg.norm(rel-rel0));ag=math.acos(float(np.clip((np.trace(R0.T@R)-1)/2,-1,1)));drift=max(drift,dr);angle=max(angle,ag)
   if len(groups)>=2 and ('thumb'in groups or'palm'in groups) and not lost_floor and not nonhand and dr<.04 and ag<.4:grip_cont+=1;grip_long=max(grip_long,grip_cont)
   else:grip_cont=0
   tilt=max(tilt,2*math.asin(min(1.,math.hypot(d.qpos[4],d.qpos[5]))));force=max(force,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
   if tick%round(.025/self.dt)==0:trace.append({'t':float(d.time),'ball':p.tolist(),'ballVelocity':d.qvel[self.sv:self.sv+3].tolist(),'paddle':r.tolist(),'normal':((d.site_xpos[self.normal]-r)/.05).tolist(),'paddleVelocity':rv.tolist(),'grip':sorted(groups)})
   if d.qpos[2]<.45 or not np.isfinite(d.qpos).all():valid=False;break
  valid=valid and not any(w.number for w in d.warning);recovered=bool(valid and d.qpos[2]>.72 and np.linalg.norm(d.qvel[:3])<.2 and tilt<.25 and force<=1.000001);retained=bool(not lost_floor and not nonhand and grip_long*self.dt>=1.5 and grip_cont*self.dt>=.5 and drift<.045 and angle<.4)
  own=len(in_bounce)==1 and NEAR-.02<=in_bounce[0]['position'][1]<TABLE_CENTER and in_bounce[0]['t']<hit_time if hit_time is not None else False
  opposite=bool(out_bounce and TABLE_CENTER<out_bounce[0]['position'][1]<=FAR+.02 and abs(out_bounce[0]['position'][0])<=TABLE_WIDTH/2+.02)
  energy_valid=bool(table_rebounds and all(x['COR'] is not None and 0<=x['COR']<=1.000001 for x in table_rebounds))
  legal=bool(self.energy_calibrated and self.paddle_material_sha is not None and energy_valid and hit_active and own and opposite and hit_episodes==1 and incoming is not None and incoming>0 and outgoing is not None and outgoing>0 and not net_hit and not illegal_ball_contact and not equipment_touch and retained and recovered)
  return {'feed':feed,'params':list(params),'paddleMaterialSha256':self.paddle_material_sha,'physicsDt':self.dt,'tableMaterialEnergyCalibrated':self.energy_calibrated,'tableRebounds':table_rebounds,'actualTableEnergyValid':energy_valid,'legalReturn':legal,'hit':hit,'activePaddleContact':hit_active,'hitTime':hit_time,'hitPosition':None if hit_pos is None else hit_pos.tolist(),'hitSpeed':hit_speed,'hitEpisodes':hit_episodes,'incomingClearanceM':incoming,'outgoingClearanceM':outgoing,'inBounce':in_bounce,'outBounce':out_bounce,'ownBounceQualified':own,'oppositeBounceQualified':opposite,'netHit':net_hit,'illegalBallContact':illegal_ball_contact,'equipmentTouch':equipment_touch,'retainedGrip':retained,'recovered':recovered,'gripSeconds':grip_long*self.dt,'maxGripDrift':drift,'maxGripAngle':angle,'peakRootTilt':tilt,'forceFraction':force,'valid':valid,'maxOutboundYMps':max_out,'trace':trace}
