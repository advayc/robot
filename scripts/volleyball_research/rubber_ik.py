from pathlib import Path
import os
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('rubber_pose.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];Controller=s['Controller'];inds=s['inds'];ids=s['handids'];smooth=s['smooth'];ready,d,c=s['prepare'](-1.2,.25,0.,.7);q=d.qpos.copy();v=d.qvel.copy();u=d.ctrl.copy();pr=c.previous.copy();phase=c.phase;target=np.asarray(ready['target']);origin=np.asarray(ready['center']);ball=m.geom('volleyball').id;hands={side+'_'+geom for side in ('left','right') for geom in ('hand_collision','rubber_hand_contact')};qroot=q[:2].copy();zero=np.zeros(3,np.float32)
print('PREP',json.dumps(ready),flush=True)
def ctrl(c,d,targets,cap,kp,keep):
 _,base,_=c.controls(d,zero)
 res=np.zeros(29,np.float32)
 for j,side in enumerate(inds):
  jp=np.zeros((3,m.nv));jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,jp,jr,ids[j]);J=jp[:,c.v[side]];err=targets[j]-d.geom_xpos[ids[j]];delta=J.T@np.linalg.solve(J@J.T+.015*np.eye(3),err)
  qaim=d.qpos[c.q[side]]+np.clip(kp*delta,-.65,.65);qaim=(1-keep)*qaim+keep*target[j]
  for n,ix in enumerate(side): qaim[n]=np.clip(qaim[n],*m.joint(t.names[ix]).range)
  res[side]=np.clip((qaim-t.default[side])/t.scale[side]-base[side],-cap,cap)
 applied=base+res;c.previous=applied.copy();d.ctrl[:]=(t.default+t.scale*applied)[c.trn]
def trial(dx,dy,dz,vz,gap,zlow,zhigh,trigger,kp,cap,keep):
 d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;d.qpos[36:39]=origin+[dx,dy,dz];d.qpos[39:43]=[1,0,0,0];d.qvel[35:]=[0,0,vz,0,0,0];mj.mj_forward(m,d);c=Controller(t,m);c.previous=pr.copy();c.phase=phase;initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact);events=[];episodes=[];last=0;maxvz=-9;maxz=-9;stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;record=False;first={};swing=None;swings=[];lowticks=0;support=0
 for k in range(600):
  time=k*.005;b=d.qpos[36:39].copy();bv=d.qvel[35:38].copy();pred=b+.07*bv;pred[0]=np.clip(pred[0],qroot[0]+.22,qroot[0]+.5);pred[1]=np.clip(pred[1],qroot[1]-.22,qroot[1]+.22)
  if swing is not None and time-swing>.23:swing=None
  if swing is None and bv[2]<-.05 and b[2]<trigger and (not swings or time-swings[-1]>.3) and 'floor' not in first:swing=time;swings.append(time)
  if k%4==0:
   if 'floor' not in first and time<1.6:
    z=zlow if swing is None else zlow+(zhigh-zlow)*smooth((time-swing)/.13);targets=np.array([[pred[0],pred[1]+gap/2,z],[pred[0],pred[1]-gap/2,z]])
    ctrl(c,d,targets,cap,kp,keep)
   else:c.controls(d,zero)
  mj.mj_step(m,d);step=k+1;touch=[];feet=set()
  for ct in d.contact:
   n1=m.geom(int(ct.geom[0])).name;n2=m.geom(int(ct.geom[1])).name
   if 'floor' in (n1,n2):
    other=n2 if n1=='floor' else n1
    if other.startswith('left_foot'):feet.add('left')
    if other.startswith('right_foot'):feet.add('right')
   if ball in ct.geom and ct.dist<=0:
    other=n2 if n1=='volleyball' else n1;first.setdefault(other,step);touch.append(other)
  support+=int(bool(feet))
  if any(x in hands for x in touch):
   if step>last+4 or not episodes:episodes.append(dict(first=step,last=step,geoms=sorted(set(touch)),pos=d.qpos[36:39].tolist(),vel=d.qvel[35:38].tolist()))
   else:episodes[-1]['last']=step;episodes[-1]['geoms']=sorted(set(episodes[-1]['geoms']+touch));episodes[-1]['pos']=d.qpos[36:39].tolist();episodes[-1]['vel']=d.qvel[35:38].tolist()
   last=step;record=True
  elif record and 'floor' not in first:
   maxvz=max(maxvz,float(d.qvel[37]));maxz=max(maxz,float(d.qpos[38]))
  ok=s['update_envelope'](m,d,stats)
  if not ok:break
 recovered=bool(ok and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15 and np.linalg.norm(d.qpos[:2]-q[:2])<.2)
 return dict(context=[dx,dy,dz,vz],params=[gap,zlow,zhigh,trigger,kp,cap,keep],initialOverlap=initial,contacts=first,episodes=episodes,swings=swings,maxVz=maxvz,apex=maxz,recovered=recovered,rootDrift=float(np.linalg.norm(d.qpos[:2]-q[:2])),supportFraction=support/(k+1),valid=ok,**stats)
if __name__=='__main__':
 for gap,zlow,zhigh,trigger,kp,cap,keep in itertools.product((.12,.18,.23),(.87,.94),(1.15,1.25),(1.14,1.23),(1.4,),(6.,),(.1,)):
  z=trial(.02,0,.4,-.4,gap,zlow,zhigh,trigger,kp,cap,keep);print(json.dumps(z),flush=True)
