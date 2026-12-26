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

def execute(m,f,prep,context,second,fade=.45,early=.12,avoid=.25,align_a=0.,align_b=0.,timing_b=0.,wrist_yaw_b=0.,impulse_gain=0.,target_horizontal=.35):
 rep,d0,c0,idx,target=prep;d=mj.MjData(m);d.qpos[:]=d0.qpos;d.qvel[:]=d0.qvel;d.ctrl[:]=d0.ctrl;actors=[PairActor(m,t,f,''),PairActor(m,t,f,'B_')]
 for c,old in zip(actors,c0):c.prior=old.prior.copy();c.phase=old.phase
 root0=np.array([d.qpos[c.rq:c.rq+3] for c in actors]);sideB=rep.get('sideB','left');yaw0=[]
 for c in actors:
  mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[c.rq+3:c.rq+7]);yaw0.append(float(np.arctan2(mat.reshape(3,3)[1,0],mat.reshape(3,3)[0,0])))
 j=m.joint('volleyball_free');bq=j.qposadr[0];bv=j.dofadr[0];ball=m.geom('volleyball').id;origin=d0.geom_xpos[m.geom('right_articulated_palm').id].copy();dx,dy,dz,vz=context;d.qpos[bq:bq+3]=origin+[dx,dy,dz];d.qpos[bq+3:bq+7]=[1,0,0,0];d.qvel[bv:]=[0,0,vz,0,0,0];mj.mj_forward(m,d);initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact)
 # Actual A palm-relative initial state and source mesh arrival estimate.
 measured=d.qpos[bq:bq+3]-d.geom_xpos[m.geom('right_articulated_palm').id];v0=float(d.qvel[bv+2]);ballpos=d.qpos[bq:bq+3].copy();hh=-np.inf
 for gi in range(m.ngeom):
  name=m.geom(gi).name
  if not (name.startswith('right_hand_') or name=='right_articulated_palm') or m.geom_type[gi]!=mj.mjtGeom.mjGEOM_MESH:continue
  mi=int(m.geom_dataid[gi]);verts=m.mesh_vert[m.mesh_vertadr[mi]:m.mesh_vertadr[mi]+m.mesh_vertnum[mi]];world=verts@d.geom_xmat[gi].reshape(3,3).T+d.geom_xpos[gi];r2=np.sum((world[:,:2]-ballpos[:2])**2,axis=1);mask=r2<=.105**2
  if mask.any():hh=max(hh,float(np.max(world[mask,2]+np.sqrt(.105**2-r2[mask]))))
 gap=max(0.,float(ballpos[2]-hh)) if np.isfinite(hh) else max(0.,float(measured[2]-.126));arrival=(v0+np.sqrt(max(0.,v0*v0+2*9.81*gap)))/9.81
 def delta_at(side,shift,gain):
  name='right_articulated_palm' if side==0 else 'B_'+sideB+'_articulated_palm';gi=m.geom(name).id;Jp=np.zeros((3,m.nv));Jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,Jp,Jr,gi);jj=actors[side].v[idx[side]];W=.18;J=np.concatenate([Jp[:,jj],W*Jr[:,jj]],axis=0);return np.clip(J.T@np.linalg.solve(J@J.T+.0015*np.eye(6),np.concatenate([gain*np.asarray(shift),np.zeros(3)])),-.20,.20)
 da=delta_at(0,[measured[0]-.03,measured[1],0.],align_a);db=np.zeros(7);predB=None;shifted_delay=0.
 a_rel=None;b_rel=None;episodes=[];last=-10;previous_side=None;contact_fault=False;stats=stats0();flights=[];samples=[];first={};ok=True;motion_b=np.array(second[:4]);delay,duration=second[4:];zero=np.zeros(3,np.float32)
 for k in range(1200):
  time=k*.005
  if k%4==0:
   aimA=target[0].copy();tr=smooth((time-float(np.clip(.06+(arrival-.16)*(1 if align_a else 0),.01,.12)))/.12);aimA[[0,3,5,4]]+=np.array([-.4,-.6,-.25,.2])*tr;aimA+=da*smooth(time/max(.04,arrival*.65))
   aimB=target[1].copy();gain_b=1.
   if a_rel is not None:
    after=time-a_rel['step']*.005;trb=smooth((after-delay-shifted_delay)/duration);aimB[[0,3,5,4]]+=motion_b*trb;aimB+=db*smooth(after/.12);aimB[6]+=wrist_yaw_b*smooth(after/.12)
    if impulse_gain and b_rel is None and d.qvel[bv+2]<.2:
     # Desired outgoing ball velocity into open corridor perpendicular to
     # actual teammate separation; align real receiving palm normal to
     # the corresponding measured incoming-to-outgoing impulse direction.
     pa=d.qpos[actors[0].rq:actors[0].rq+2];pb=d.qpos[actors[1].rq:actors[1].rq+2];sep=pb-pa;corridor=np.array([-sep[1],sep[0]]);corridor*=1 if corridor[1]>=0 else -1;corridor/=max(np.linalg.norm(corridor),1e-6);desired=np.array([*(target_horizontal*corridor),1.5]);incoming=d.qvel[bv:bv+3].copy();normal_goal=desired-incoming;normal_goal/=max(np.linalg.norm(normal_goal),1e-6);wg=m.body('B_'+sideB+'_wrist_yaw_link').id;pg=m.geom('B_'+sideB+'_articulated_palm').id;n=d.xmat[wg].reshape(3,3)[:,1].copy();n*=1 if n[2]>=0 else -1;er=np.cross(n,normal_goal);Jp=np.zeros((3,m.nv));Jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,Jp,Jr,pg);jj=actors[1].v[idx[1][4:7]];J=Jr[:,jj];delta=J.T@np.linalg.solve(J@J.T+.03*np.eye(3),impulse_gain*er);aimB[4:7]+=np.clip(delta,-.20,.20)*smooth((after-.08)/.08)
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
   last=step;previous_side=side;wg=m.body('right_wrist_yaw_link' if side==0 else 'B_'+sideB+'_wrist_yaw_link').id;pg=m.geom('right_articulated_palm' if side==0 else 'B_'+sideB+'_articulated_palm').id;episodes[-1]['palmNormal']=d.xmat[wg].reshape(3,3)[:,1].tolist();episodes[-1]['palmCenter']=d.geom_xpos[pg].tolist()
  elif not touch and episodes and 'floor' not in first:
   if a_rel is None and episodes[-1]['side']==0:
    a_rel=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist());bp=d.qpos[bq:bq+3].copy();vv=d.qvel[bv:bv+3].copy();disc=vv[2]**2-2*9.81*(1.205-bp[2]);flight=(vv[2]+np.sqrt(max(0.,disc)))/9.81;predB=bp[:2]+vv[:2]*flight;db=delta_at(1,[predB[0]-.465,predB[1]+.342,0.],align_b);shifted_delay=float(np.clip(timing_b*(flight-.276),-.06,.08))
   if b_rel is None and episodes[-1]['side']==1:b_rel=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist())
  if not ok:break
 drift=[float(np.linalg.norm(d.qpos[c.rq:c.rq+2]-root0[i,:2])) for i,c in enumerate(actors)];recovered=bool(ok and max(drift)<.2 and all(d.qpos[c.rq+2]>.73 and np.linalg.norm(d.qvel[c.rv:c.rv+3])<.15 for c in actors));floor=first.get('floor');clean=bool(len(episodes)>=2 and episodes[0]['side']==0 and episodes[1]['side']==1 and len(flights)>=2 and floor and flights[0]['first']==episodes[0]['last']+1 and flights[0]['last']==episodes[1]['first']-1 and flights[0]['last']-flights[0]['first']>=10 and flights[1]['first']==episodes[1]['last']+1 and flights[1]['last']-flights[1]['first']>=10 and flights[0]['vzStart']>.7 and flights[1]['vzStart']>.5 and all(abs(x['accel']+9.81)<.02 for x in flights[:2]) and all(hand_side(n) is not None or n=='floor' or st>floor for n,st in first.items()) and recovered and not initial and not contact_fault)
 return dict(context=list(context),second=list(second),fade=fade,early=early,avoid=avoid,alignA=align_a,alignB=align_b,timingB=timing_b,wristYawB=wrist_yaw_b,impulseGain=impulse_gain,targetHorizontalMps=target_horizontal,alignmentA=da.tolist(),alignmentB=db.tolist(),predictedInterceptB=None if predB is None else predB.tolist(),arrivalEstimateA=float(arrival),initialOverlap=initial,firstContacts=first,episodes=episodes,flights=flights,releaseA=a_rel,releaseB=b_rel,contactFault=contact_fault,recovered=recovered,rootDrift=drift,cleanTeammatePass=clean,valid=ok,**stats)
if __name__=='__main__':
 for sep,xoff,r in ((.55,.15,.2),(.6,.15,.2),(.65,.15,.25)):
  xml,f=make_pair(p,sep,x_offset=xoff);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,r);print('PREP',json.dumps(prep[0]),flush=True)
  if not prep[0]['valid']:continue
  for second,fade,early,avoid in itertools.product(((-.4,-.6,-.25,-.2,.12,.12),(-.4,-.6,-.25,-.2,.18,.12)),(.25,.45),(.08,.18),(.2,.4)):
   z=execute(m,f,prep,(.03,0.,.3,-.3),second,fade,early,avoid);z.update(sep=sep,xoff=xoff,rollB=r);print(json.dumps(z),flush=True)
