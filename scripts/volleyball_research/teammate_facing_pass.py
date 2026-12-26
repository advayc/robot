from pathlib import Path
import os
import json,itertools,math
from pathlib import Path
import mujoco as mj,numpy as np
from training.volleyball_residual.teammate import make_pair,prepare,envelope,stats0,PairActor,contact_sets
from training.volleyball_residual.teacher import Teacher
from training.volleyball_residual.standing_volley import smooth
p=Path(os.environ.get('ROBOT_G1_POLICY_DIR','public/policies/unitree-g1'));t=Teacher(p)
def hand_side(name):
 n=name.removeprefix('B_')
 if 'articulated_palm' in n or '_hand_' in n:return 1 if name.startswith('B_') else 0
 return None

def execute(m,f,prep,context,second,fade=.45,early=.12,avoid=.25):
 rep,d0,c0,idx,target=prep;d=mj.MjData(m);d.qpos[:]=d0.qpos;d.qvel[:]=d0.qvel;d.ctrl[:]=d0.ctrl;actors=[PairActor(m,t,f,''),PairActor(m,t,f,'B_')]
 for c,old in zip(actors,c0):c.prior=old.prior.copy();c.phase=old.phase
 root0=np.array([d.qpos[c.rq:c.rq+3] for c in actors]);yaw0=[]
 for c in actors:
  mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[c.rq+3:c.rq+7]);yaw0.append(float(np.arctan2(mat.reshape(3,3)[1,0],mat.reshape(3,3)[0,0])))
 j=m.joint('volleyball_free');bq=j.qposadr[0];bv=j.dofadr[0];ball=m.geom('volleyball').id;origin=d0.geom_xpos[m.geom('right_articulated_palm').id].copy();dx,dy,dz,vz=context;d.qpos[bq:bq+3]=origin+[dx,dy,dz];d.qpos[bq+3:bq+7]=[1,0,0,0];d.qvel[bv:]=[0,0,vz,0,0,0];mj.mj_forward(m,d);initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact)
 a_rel=None;b_rel=None;episodes=[];last=-10;previous_side=None;contact_fault=False;stats=stats0();flights=[];samples=[];first={};ok=True;motion_b=np.array(second[:4]);delay,duration=second[4:];zero=np.zeros(3,np.float32)
 for k in range(1200):
  time=k*.005
  if k%4==0:
   aimA=target[0].copy();tr=smooth((time-.06)/.12);aimA[[0,3,5,4]]+=np.array([-.4,-.6,-.25,.2])*tr
   aimB=target[1].copy();gain_b=1.
   if a_rel is not None:
    trb=smooth((time-a_rel['step']*.005-delay)/duration);aimB[[0,3,5,4]]+=motion_b*trb
   fadeA=(a_rel['step']*.005+.08) if a_rel else .35;fadeB=(b_rel['step']*.005) if b_rel else .8
   for i,(c,aim,gain,fb) in enumerate(zip(actors,[aimA,aimB],[1.,gain_b],[fadeA,fadeB])):
    cmd=zero.copy()
    rel=a_rel if i==0 else b_rel
    if (rel is not None and time>rel['step']*.005+early) or time>fb+fade+.10:
     q=d.qpos[c.rq:c.rq+7];mat=np.zeros(9);mj.mju_quat2Mat(mat,q[3:7]);R=mat.reshape(3,3);err=root0[i,:2]-q[:2];other=actors[1-i];sepvec=q[:2]-d.qpos[other.rq:other.rq+2];distance=float(np.linalg.norm(sepvec));away=sepvec/max(distance,1e-6);extra=avoid*max(0.,min(1.,(.68-distance)/.2))*away;world=np.clip(1.2*err-.2*d.qvel[c.rv:c.rv+2]+extra,-.35,.35);local=R.T@np.array([*world,0.]);yaw=np.arctan2(R[1,0],R[0,0]);yaw=float(np.arctan2(np.sin(yaw-yaw0[i]),np.cos(yaw-yaw0[i])));cmd=np.array([local[0],local[1],np.clip(-.7*yaw,-.2,.2)],np.float32)
     if np.linalg.norm(err)<.04 and abs(yaw)<.08:cmd.fill(0.)
    c.controls(d,cmd,aim,idx[i],gain*(1-smooth((time-fb)/fade)))
  mj.mj_step(m,d);step=k+1;ok,touch=envelope(m,d,actors,stats);sides={hand_side(n) for n in touch if hand_side(n) is not None}
  for n in touch:first.setdefault(n,step)
  if len(sides)>1:contact_fault=True
  if touch:
   if len(samples)>=5:flights.append(dict(first=samples[0][0],last=samples[-1][0],accel=float(np.polyfit(np.asarray(samples)[:,0]*.005,np.asarray(samples)[:,1],1)[0]),vzStart=samples[0][1],maxZ=max(x[2] for x in samples)))
   samples=[]
  elif episodes and 'floor' not in first:samples.append([step,float(d.qvel[bv+2]),float(d.qpos[bq+2])])
  if sides:
   side=next(iter(sides))
   if not episodes or side!=previous_side or step>last+4:episodes.append(dict(side=side,first=step,last=step,geoms=sorted(set(touch)),pos=d.qpos[bq:bq+3].tolist(),vel=d.qvel[bv:bv+3].tolist()))
   else:episodes[-1].update(last=step,geoms=sorted(set(episodes[-1]['geoms']+touch)),pos=d.qpos[bq:bq+3].tolist(),vel=d.qvel[bv:bv+3].tolist())
   last=step;previous_side=side
  elif not touch and episodes and 'floor' not in first:
   if a_rel is None and episodes[-1]['side']==0:a_rel=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist())
   if b_rel is None and episodes[-1]['side']==1:b_rel=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist())
  if not ok:break
 drift=[float(np.linalg.norm(d.qpos[c.rq:c.rq+2]-root0[i,:2])) for i,c in enumerate(actors)];recovered=bool(ok and max(drift)<.2 and all(d.qpos[c.rq+2]>.73 and np.linalg.norm(d.qvel[c.rv:c.rv+3])<.15 for c in actors));floor=first.get('floor');clean=bool(len(episodes)>=2 and episodes[0]['side']==0 and episodes[1]['side']==1 and len(flights)>=2 and floor and flights[0]['first']==episodes[0]['last']+1 and flights[0]['last']==episodes[1]['first']-1 and flights[0]['last']-flights[0]['first']>=10 and flights[1]['first']==episodes[1]['last']+1 and flights[1]['last']-flights[1]['first']>=10 and flights[0]['vzStart']>.7 and flights[1]['vzStart']>.5 and all(abs(x['accel']+9.81)<.02 for x in flights[:2]) and all(hand_side(n) is not None or n=='floor' or st>floor for n,st in first.items()) and recovered and not initial and not contact_fault)
 return dict(context=list(context),second=list(second),fade=fade,early=early,avoid=avoid,initialOverlap=initial,firstContacts=first,episodes=episodes,flights=flights,releaseA=a_rel,releaseB=b_rel,contactFault=contact_fault,recovered=recovered,rootDrift=drift,cleanTeammatePass=clean,valid=ok,**stats)
if __name__=='__main__':
 for sep,xoff,r in ((.65,.9,.2),(.65,1.,.2),(.75,.9,.2),(.65,.9,.25)):
  xml,f=make_pair(p,sep,x_offset=xoff,yaw_b=math.pi);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,r,'right');print('PREP',json.dumps(prep[0]),flush=True)
  if not prep[0]['valid']:continue
  for second in ((0.,0.,0.,0.,.12,.12),(-.3,-.4,-.25,.2,.08,.12),(-.4,-.6,-.25,.2,.12,.12),(-.4,-.6,-.25,.2,.18,.12),(-.3,-.4,0.,0.,.12,.12)):
   z=execute(m,f,prep,(.03,0.,.3,-.3),second,.25,.08,.2);z.update(sep=sep,xoff=xoff,rollB=r,yawB=math.pi);print(json.dumps(z),flush=True)
