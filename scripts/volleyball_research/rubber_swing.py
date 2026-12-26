from pathlib import Path
import os
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('rubber_pose.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];Controller=s['Controller'];inds=s['inds'];drive=s['drive'];smooth=s['smooth'];ready,d,c=s['prepare'](-1.2,.25,0.,.7)
print('PREP',json.dumps(ready),flush=True);q=d.qpos.copy();v=d.qvel.copy();u=d.ctrl.copy();pr=c.previous.copy();phase=c.phase;target=np.asarray(ready['target']);origin=np.asarray(ready['center']);ball=m.geom('volleyball').id;hands={side+'_'+geom for side in ('left','right') for geom in ('hand_collision','rubber_hand_contact')};print('root',q[:7].tolist(),flush=True)
def trial(dx,dy,dz,vx,vy,vz,sp,el,start,dur,roll=0.):
 d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;d.qpos[36:39]=origin+[dx,dy,dz];d.qpos[39:43]=[1,0,0,0];d.qvel[35:]=[vx,vy,vz,0,0,0];mj.mj_forward(m,d);c=Controller(t,m);c.previous=pr.copy();c.phase=phase;initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact);first={};episodes=[];last=0;touch_out=[];apex=-1;apexpos=None;maxvz=-9;stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;record=False;settled=[]
 for k in range(600):
  time=k*.005
  if k%4==0:
   tr=smooth((time-start)/dur);aim=target.copy();aim[:,0]+=sp*tr;aim[:,3]+=el*tr;aim[:,1]+=[roll*tr,-roll*tr];drive(c,d,aim,gain=1-smooth((time-1.15)/.85))
  mj.mj_step(m,d);step=k+1;touch=[]
  for ct in d.contact:
   if ball in ct.geom and ct.dist<=0:
    other=int(ct.geom[0] if ct.geom[1]==ball else ct.geom[1]);name=m.geom(other).name;first.setdefault(name,step);touch.append(name)
  if any(x in hands for x in touch):
   if step>last+4 or not episodes:episodes.append([step,step,sorted(set(touch)),d.qpos[36:39].tolist()])
   else:episodes[-1][1]=step;episodes[-1][2]=sorted(set(episodes[-1][2]+touch));episodes[-1][3]=d.qpos[36:39].tolist()
   last=step;touch_out=d.qvel[35:38].tolist();record=True
  elif record and 'floor' not in first:
   maxvz=max(maxvz,float(d.qvel[37]));
   if d.qpos[38]>apex:apex=float(d.qpos[38]);apexpos=d.qpos[36:39].tolist()
  ok=s['update_envelope'](m,d,stats);
  if not ok:break
 recovered=bool(ok and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15 and np.linalg.norm(d.qpos[:2]-q[:2])<.2)
 return dict(context=[dx,dy,dz,vx,vy,vz],motion=[sp,el,start,dur,roll],initialOverlap=initial,contacts=first,episodes=episodes,touchOut=touch_out,apex=apex,apexPos=apexpos,maxVz=maxvz,recovered=recovered,rootDrift=float(np.linalg.norm(d.qpos[:2]-q[:2])),valid=ok,**stats)
if __name__=='__main__':
 for dx,dy,dz,vz in ((0.,0.,.32,-.5),(.04,0.,.32,-.5),(-.04,0.,.32,-.5),(.02,.03,.32,-.5),(.02,-.03,.32,-.5)):
  for sp,el,start,dur,roll in ((0,0,.1,.25,0),(-.4,.2,.05,.2,0),(-.6,.0,.06,.2,0),(-.7,-.4,.08,.25,0),(-.4,.2,.02,.15,-.08),(-.8,.1,.0,.2,-.08),(-.4,-.3,.1,.2,-.06),(-.25,.3,.08,.2,.05)):
   z=trial(dx,dy,dz,0.,0.,vz,sp,el,start,dur,roll);print(json.dumps(z),flush=True)
