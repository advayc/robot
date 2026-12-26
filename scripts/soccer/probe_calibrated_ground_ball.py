"""Simulation-only benign soccer foot-to-free-ball ground interaction.
No targeting people, no hardware, no external forces, attachments, ball
respawns or post-reset ball/root position writes. Official G1 actor unchanged.
"""
from pathlib import Path
import numpy as np,mujoco as mj,json,hashlib,sys,xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'scripts'))
import validate_g1_official_velocity as teacher
OUT=ROOT/'.cache/soccer/calibrated';OUT.mkdir(exist_ok=True,parents=True)
SOURCE=ROOT/'public/policies/unitree-g1/physics.xml'
R=.11;M=.43;DT=.005
def build():
 r=E.parse(SOURCE).getroot()
 assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()==teacher.cfg['modelSha256']
 b=E.SubElement(r.find('worldbody'),'body',name='soccer_ball_body',pos=f'.4 0 {R}')
 E.SubElement(b,'freejoint',name='soccer_ball_free')
 I=2/3*M*R*R
 E.SubElement(b,'inertial',pos='0 0 0',mass=str(M),diaginertia=' '.join([str(I)]*3))
 E.SubElement(b,'geom',name='soccer_ball',type='sphere',size=str(R),mass='0',rgba='.95 .95 .95 1',contype='1',conaffinity='1',condim='3',priority='1',friction='.65 .008 .02',solref='-35000 -25',solimp='.95 .99 .001')
 # Explicit ball-floor rolling/torsional friction; original robot ground contacts untouched.
 E.SubElement(r.find('contact'),'pair',geom1='floor',geom2='soccer_ball',condim='6',friction='.65 .65 .008 .02 .02',solref='.025 .16',solimp='.95 .99 .001')
 k=r.find('keyframe/key');k.set('qpos',k.get('qpos')+f' .4 0 {R} 1 0 0 0')
 xml=E.tostring(r,encoding='unicode');m=mj.MjModel.from_xml_string(xml)
 assert (m.nq,m.nv,m.nu,m.neq)==(43,41,29,0)
 assert m.opt.timestep==DT and np.allclose(m.opt.gravity,[0,0,-9.81])
 assert np.array_equal(m.actuator_gainprm,teacher.m.actuator_gainprm) and np.array_equal(m.actuator_forcerange,teacher.m.actuator_forcerange)
 return xml,m
xml,m=build();d=mj.MjData(m)
ball=m.geom('soccer_ball').id;floor=m.geom('floor').id
qball=m.joint('soccer_ball_free').qposadr[0];vball=m.joint('soccer_ball_free').dofadr[0]
assert m.geom_size[ball,0]==R and m.body_mass[m.geom_bodyid[ball]]==M
assert np.allclose(m.body_inertia[m.geom_bodyid[ball]],2/3*M*R*R)
names=teacher.policy_names;qadr=np.array([m.joint(n).qposadr[0] for n in names]);vadr=np.array([m.joint(n).dofadr[0] for n in names]);trn=np.array([names.index(m.joint(int(m.actuator_trnid[i,0])).name)for i in range(29)])
assert np.array_equal(qadr,teacher.qadr) and np.array_equal(vadr,teacher.vadr) and np.array_equal(trn,teacher.trn)
feet=[[m.geom(f'{s}_foot{i+1}_collision').id for i in range(7)]for s in ['left','right']]
def case_reset(case):
 mj.mj_resetDataKeyframe(m,d,0);d.qpos[qball:qball+3]=[case['x'],case['y'],R];d.qvel[vball:vball+6]=0
 if case.get('yaw'):
  a=case['yaw'];d.qpos[3:7]=[np.cos(a/2),0,0,np.sin(a/2)]
 if case.get('knee'):
  d.qpos[qadr[names.index('left_knee_joint')]]+=case['knee']
 mj.mj_forward(m,d)
def contacts():
 f=[False,False];touch=set();other=set();ground=False
 for c in d.contact[:d.ncon]:
  a,b=int(c.geom1),int(c.geom2);g=b if a==floor else a if b==floor else -1
  for i,fs in enumerate(feet):
   if g in fs:f[i]=True
  if ball in (a,b):
   o=b if a==ball else a
   if o==floor:ground=True
   elif o in feet[0]:touch.add('left')
   elif o in feet[1]:touch.add('right')
   else:other.add(m.geom(o).name or f'geom{o}@{m.body(m.geom_bodyid[o]).name}')
 return f,touch,other,ground
def run(case,mode='forward',speed=.5,walk_end=2.6,duration=5.):
 case_reset(case);init=contacts();assert not init[1] and not init[2],(case,init)
 start=d.qpos[:3].copy();bstart=d.qpos[qball:qball+3].copy();last=np.zeros(29,np.float32);phase=0.;force=0.;tilt=0.;minz=2.;peakball=R;peakv=0.;groundticks=0;nearGroundTicks=0;bodyticks=0;other=set();episodes=[];last_touch=-999;postTouchMaxDistance=0.;passDone=False;trace=[];swings=[0,0];prior=[False,False]
 for k in range(round(duration/.02)):
  sec=k*.02
  cmd=np.zeros(3,np.float32)
  if mode=='short-pass-feedback' and episodes and last_touch<k*4-4:
   # Approximate remaining travel from independently calibrated rolling
   # deceleration; only ordinary gait commands, latched stop at sufficient
   # physical pass travel, no force or ball writes.
   vx=float(max(0,d.qvel[vball]));speed_now=float(np.linalg.norm(d.qvel[vball:vball+2]));pred=float(d.qpos[qball]-bstart[0])+vx*speed_now/(2*.86)
   gap=float(d.qpos[qball]-d.qpos[0]);passDone|=pred>=.30 or gap<.08 or gap>.7
  if mode!='neutral' and .2<=sec<walk_end and not (mode=='short-pass' and episodes and last_touch<k*4-4) and not passDone:
   cmd[0]=speed
   if mode=='short-pass-feedback' and episodes:
    dx=float(d.qpos[qball]-d.qpos[0]);dy=float(d.qpos[qball+1]-d.qpos[1])
    cmd[0]=.32
    cmd[1]=np.clip(1.4*(dy-(.10 if dy>=0 else -.10)),-.12,.12)
   if mode in ('follow','dribble','local-dribble'):
    delta=d.qpos[qball:qball+2]-d.qpos[:2]
    # Benign ball following, only bounded ordinary gait velocity.
    # Measured simulation state, not a vision policy.
    if delta[0]<.06:cmd[0]=0.
    elif delta[0]>.4:cmd[0]=min(.65,speed+.15)
    cmd[1]=np.clip(1.5*(delta[1]-case['y']),-.18,.18)
    if mode in ('dribble','local-dribble'):
     # Keep the free ball close ahead of the left foot, not chase at speed.
     # Policy uses measured sim state (not a trained soccer/vision policy).
     cmd[0]=np.clip(speed+1.5*(delta[0]-.32),.15,.70) if delta[0]>.08 else 0.
     cmd[1]=np.clip(1.8*(delta[1]-.11),-.22,.22)
     if mode=='local-dribble':
      RM=np.zeros(9);mj.mju_quat2Mat(RM,d.qpos[3:7]);RM=RM.reshape(3,3)
      delta_local=RM.T@np.array([delta[0],delta[1],0.])
      yaw=np.arctan2(RM[1,0],RM[0,0])
      lateral_target=.11-np.clip(.5*(d.qpos[qball+1]-bstart[1]),-.04,.04)
      cmd[0]=np.clip(speed+1.6*(delta_local[0]-.32),.08,.60) if delta_local[0]>.08 else 0.
      cmd[1]=np.clip(2.0*(delta_local[1]-lateral_target),-.20,.20)
      cmd[2]=np.clip(-1.2*yaw,-.25,.25)
  Rm=np.zeros(9);mj.mju_quat2Mat(Rm,d.qpos[3:7]);Rm=Rm.reshape(3,3)
  phase=(phase+.02/.6)%1;gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
  obs=np.concatenate([d.qvel[3:6],Rm.T@np.array([0,0,-1.]),cmd,gp,d.qpos[qadr]-teacher.default,d.qvel[vadr],last]).astype(np.float32)
  last=teacher.policy(obs.reshape(1,98));d.ctrl[:]=(teacher.default+teacher.scale*last)[trn]
  for j in range(4):
   mj.mj_step(m,d);tick=k*4+j+1
   f,touch,o,ground=contacts();groundticks+=ground;nearGroundTicks+=int(d.qpos[qball+2]<=R+.025);other.update(o);force=max(force,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
   if touch:
    bodyticks+=1
    if tick-last_touch>=16 or not episodes:
     episodes.append({'firstTick':tick,'lastTick':tick,'feet':sorted(touch),'ballStart':d.qpos[qball:qball+3].tolist(),'ballEnd':d.qpos[qball:qball+3].tolist()})
    else:
     episodes[-1]['lastTick']=tick;episodes[-1]['feet']=sorted(set(episodes[-1]['feet'])|touch);episodes[-1]['ballEnd']=d.qpos[qball:qball+3].tolist()
    last_touch=tick
   if episodes:postTouchMaxDistance=max(postTouchMaxDistance,float(np.linalg.norm(d.qpos[qball:qball+2]-d.qpos[:2])))
   peakball=max(peakball,float(d.qpos[qball+2]));peakv=max(peakv,float(np.linalg.norm(d.qvel[vball:vball+3])))
  for i in range(2):
   if prior[i] and not f[i] and f[1-i]:swings[i]+=1
  prior=f;tilt=max(tilt,float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))));minz=min(minz,float(d.qpos[2]))
  trace.append({'time':float(d.time),'root':d.qpos[:3].tolist(),'ball':d.qpos[qball:qball+3].tolist()})
  if d.qpos[2]<.65 or tilt>.22 or not np.isfinite(d.qpos).all():break
 rd=d.qpos[:3]-start;bd=d.qpos[qball:qball+3]-bstart
 result={'case':case,'mode':mode,'speed':speed,'walkEnd':walk_end,'time':float(d.time),'rootDisplacement':rd.tolist(),'ballDisplacement':bd.tolist(),'ballPeakHeight':peakball,'ballPeakSpeed':peakv,'ballGroundTicks':groundticks,'ballNearGroundTicks':nearGroundTicks,'postTouchMaxBallDistance':postTouchMaxDistance,'ballFootTicks':bodyticks,'episodes':episodes,'otherContacts':sorted(other),'swings':swings,'finalFeet':f,'minHeight':minz,'peakTilt':tilt,'forceRatio':force,'rootSpeed':float(np.linalg.norm(d.qvel[:2])),'ballFinalSpeed':float(np.linalg.norm(d.qvel[vball:vball+3]))}
 safe=(d.time>duration-.001 and minz>.72 and tilt<.18 and force<=1.000001 and all(f) and result['rootSpeed']<.05 and not other)
 result['passGroundTap']=bool(safe and bodyticks>0 and bd[0]>.25 and abs(bd[1])<.5 and peakball<R+.08 and groundticks>=900)
 result['passGroundLane']=bool(safe and bodyticks>0 and .5<bd[0]<3.0 and abs(bd[1])<.45 and peakball<R+.035 and nearGroundTicks>=duration/DT*.97 and groundticks>=duration/DT*.20 and result['ballFinalSpeed']<.5)
 result['passDribble']=bool(result['passGroundTap'] and len(episodes)>=2 and rd[0]>.4 and bd[0]>.45 and -0.10<d.qpos[qball]-d.qpos[0]<.8)
 result['passShortGround']=bool(safe and bodyticks>0 and .25<=bd[0]<=1.5 and abs(bd[1])<=.35 and peakball<R+.06 and nearGroundTicks>=duration/DT*.93 and groundticks>=duration/DT*.20 and result['ballFinalSpeed']<.08)
 result['passCloseDribble']=bool(result['passGroundLane'] and len(episodes)>=3 and rd[0]>.65 and bd[0]>.65 and postTouchMaxDistance<.95 and .03<d.qpos[qball]-d.qpos[0]<.65 and abs(d.qpos[qball+1]-d.qpos[1])<.28)
 return result,trace
if __name__=='__main__':
 rows=[]
 # Different development cases, not the original sealed seed16821 outcomes.
 contexts=[(.455,.10),(.465,.12),(.475,.10),(.45,.12),(.46,.11),(.48,.115)]
 for x,y in contexts:
  for mode,speed,end,duration in [('short-pass-feedback',.5,2.6,5.),('local-dribble',.30,5.2,7.),('local-dribble',.32,5.2,7.),('local-dribble',.34,5.2,7.)]:
   result,trace=run({'x':x,'y':y},mode,speed,end,duration)
   rows.append(result)
   print(x,y,mode,speed,'pass',result['passShortGround'],'lane',result['passGroundLane'],'close',result['passCloseDribble'],'episodes',len(result['episodes']),'ball',np.round(result['ballDisplacement'],3),'root',np.round(result['rootDisplacement'],3),'height',round(result['ballPeakHeight'],3),'other',result['otherContacts'],flush=True)
 (OUT/'feedback-development.json').write_text(json.dumps({'sourceModelSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'radius':R,'mass':M,'cases':rows},indent=2))
 print('PASS FEEDBACK DEV',sum(r['passShortGround'] for r in rows),sum(r['passCloseDribble'] for r in rows),len(rows))
