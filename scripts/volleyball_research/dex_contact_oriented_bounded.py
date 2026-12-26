from pathlib import Path
import os
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_pose_sequential.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];SplitActor=s['SplitActor'];fingers=s['fingers'];drive=s['drive'];smooth=s['smooth'];bq=s['bq'];bv=s['bv'];ball=s['ball'];ready,d,c=s['prepare'](-.6,.18,0,.3,wrist=.5,wristroll=.8,cap=2);q=d.qpos.copy();v=d.qvel.copy();u=d.ctrl.copy();pr=c.prior.copy();phase=c.phase;target=np.asarray(ready['target']);origin=np.asarray(ready['palms'][1]);print('PREP',json.dumps(ready),flush=True)

def trial(dx,dy,dz,vz,curl,start,dur,sp=0.,el=0.):
 d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;d.qpos[bq:bq+3]=origin+[dx,dy,dz];d.qpos[bq+3:bq+7]=[1,0,0,0];d.qvel[bv:]=[0,0,vz,0,0,0];mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=pr.copy();c.phase=phase;initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact);episodes=[];last=0;maxvz=-9;maxz=-9;first={};stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;finger_motion=0.;support=0;first_release=None;start_q={n:d.qpos[m.joint(n).qposadr[0]] for n in fingers}
 for k in range(600):
  time=k*.005
  if k%4==0:
   tr=smooth((time-start)/dur);aim=target.copy();aim[1,0]+=sp*tr;aim[1,3]+=el*tr;drive(c,d,aim,cap=2.,gain=1-smooth((time-1.2)/1.4),curl=curl*tr*(1-smooth((time-.5)/.4)))
  mj.mj_step(m,d);step=k+1;touch=[];feet=set();finger_motion=max(finger_motion,max(abs(d.qpos[m.joint(n).qposadr[0]]-x) for n,x in start_q.items()))
  for ct in d.contact:
   a,b=map(int,ct.geom);n1=m.geom(a).name;n2=m.geom(b).name
   if 'floor' in (n1,n2):
    other=n2 if n1=='floor' else n1
    if other.startswith('left_foot'):feet.add('left')
    if other.startswith('right_foot'):feet.add('right')
   if ball in (a,b) and ct.dist<=0:
    name=n2 if a==ball else n1;first.setdefault(name,step);touch.append(name)
  support+=int(bool(feet))
  if any('_hand_' in x or 'articulated_palm' in x for x in touch):
   if step>last+4 or not episodes:episodes.append(dict(first=step,last=step,geoms=sorted(set(touch)),pos=d.qpos[bq:bq+3].tolist(),vel=d.qvel[bv:bv+3].tolist()))
   else:episodes[-1]['last']=step;episodes[-1]['geoms']=sorted(set(episodes[-1]['geoms']+touch));episodes[-1]['pos']=d.qpos[bq:bq+3].tolist();episodes[-1]['vel']=d.qvel[bv:bv+3].tolist()
   last=step
  elif last and 'floor' not in first:
   if first_release is None:first_release=dict(step=step,vel=d.qvel[bv:bv+3].tolist())
   maxvz=max(maxvz,float(d.qvel[bv+2]));maxz=max(maxz,float(d.qpos[bq+2]))
  ok=s['update_envelope'](m,d,stats)
  if not ok:break
 recovered=bool(ok and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15 and np.linalg.norm(d.qpos[:2]-q[:2])<.2)
 return dict(context=[dx,dy,dz,vz],motion=[curl,start,dur,sp,el],initialOverlap=initial,contacts=first,episodes=episodes,firstRelease=first_release,maxVz=maxvz,apex=maxz,fingerMotionRad=float(finger_motion),recovered=recovered,rootDrift=float(np.linalg.norm(d.qpos[:2]-q[:2])),supportFraction=support/(k+1),valid=ok,**stats)
if __name__=='__main__':
 for dx,dy,dz,vz in ((.04,0.,.25,-.3),(.06,0.,.25,-.3),(.04,-.025,.25,-.3),(.04,.025,.25,-.3)):
  for curl,start,dur,sp,el in ((0,.08,.15,0.,0.),(.5,.08,.15,0.,0.),(1.,.08,.15,0.,0.),(.5,.08,.15,-.15,-.1),(.5,.05,.1,-.25,-.2),(1.,.05,.1,-.25,-.2),(0,.05,.1,-.25,-.2)):
   z=trial(dx,dy,dz,vz,curl,start,dur,sp,el);print(json.dumps(z),flush=True)
