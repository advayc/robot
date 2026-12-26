import json,itertools,math,os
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

def execute(m,f,prep,context,second,fade=.45,early=.12,avoid=.25,align_a=0.,align_b=0.,timing_b=0.,wrist_yaw_b=0.,capture_only=False,predictor=None,anticipate_gain=0.):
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
 observed=np.array([*measured,v0]);pre_pred=None;pre_db=np.zeros(7);B_initial=d.geom_xpos[m.geom('B_'+sideB+'_articulated_palm').id].copy()
 if predictor is not None:
  pre_pred=np.r_[1.,(observed-np.asarray(predictor['mean']))/np.asarray(predictor['scale'])]@np.asarray(predictor['coefficients']);pre_db=delta_at(1,[pre_pred[0]-.465,pre_pred[1]+.342,0.],anticipate_gain)
 a_rel=None;b_rel=None;episodes=[];last=-10;previous_side=None;contact_fault=False;stats=stats0();flights=[];samples=[];first={};ok=True;motion_b=np.array(second[:4]);delay,duration=second[4:];zero=np.zeros(3,np.float32)
 for k in range(1200):
  time=k*.005
  if k%4==0:
   aimA=target[0].copy();tr=smooth((time-float(np.clip(.06+(arrival-.16)*(1 if align_a else 0),.01,.12)))/.12);aimA[[0,3,5,4]]+=np.array([-.4,-.6,-.25,.2])*tr;aimA+=da*smooth(time/max(.04,arrival*.65))
   aimB=target[1].copy();gain_b=1.
   if a_rel is None and anticipate_gain:aimB+=pre_db*smooth(time/.12)
   if a_rel is not None:
    after=time-a_rel['step']*.005;trb=smooth((after-delay-shifted_delay)/duration);aimB[[0,3,5,4]]+=motion_b*trb;aimB+=db*smooth(after/.12);aimB[6]+=wrist_yaw_b*smooth(after/.12)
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
    if capture_only:
     cb=actors[1];return dict(context=list(context),sourceReleaseStep=step,sourceFirstContact=episodes[0],sourceAContacts=first,ballQpos=d.qpos[bq:bq+7].tolist(),ballQvel=d.qvel[bv:bv+6].tolist(),receiverQpos=d.qpos[cb.rq:cb.rq+50].tolist(),receiverQvel=d.qvel[cb.rv:cb.rv+49].tolist(),receiverCtrl=d.ctrl[43:86].tolist(),receiverPrior=cb.prior.tolist(),receiverPhase=cb.phase,receiverTarget=aimB.tolist(),observedAlignmentM=measured.tolist(),observedVerticalMps=v0,arrivalEstimateS=float(arrival),prePredictedInterceptM=None if pre_pred is None else pre_pred.tolist(),preAlignmentGain=anticipate_gain,preAlignmentRad=(aimB-target[1]).tolist(),receiverInitialPalmCenter=B_initial.tolist(),receiverPalmCenter=d.geom_xpos[m.geom('B_right_articulated_palm').id].tolist(),predictedInterceptB=predB.tolist(),actualSourcePairHealthy=bool(ok and not stats['robotCollision'] and not initial and all(hand_side(n)==0 for n in first)))
   if b_rel is None and episodes[-1]['side']==1:b_rel=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist())
  if not ok:break
 drift=[float(np.linalg.norm(d.qpos[c.rq:c.rq+2]-root0[i,:2])) for i,c in enumerate(actors)];recovered=bool(ok and max(drift)<.2 and all(d.qpos[c.rq+2]>.73 and np.linalg.norm(d.qvel[c.rv:c.rv+3])<.15 for c in actors));floor=first.get('floor');clean=bool(len(episodes)>=2 and episodes[0]['side']==0 and episodes[1]['side']==1 and len(flights)>=2 and floor and flights[0]['first']==episodes[0]['last']+1 and flights[0]['last']==episodes[1]['first']-1 and flights[0]['last']-flights[0]['first']>=10 and flights[1]['first']==episodes[1]['last']+1 and flights[1]['last']-flights[1]['first']>=10 and flights[0]['vzStart']>.7 and flights[1]['vzStart']>.5 and all(abs(x['accel']+9.81)<.02 for x in flights[:2]) and all(hand_side(n) is not None or n=='floor' or st>floor for n,st in first.items()) and recovered and not initial and not contact_fault)
 return dict(context=list(context),second=list(second),fade=fade,early=early,avoid=avoid,alignA=align_a,alignB=align_b,timingB=timing_b,wristYawB=wrist_yaw_b,alignmentA=da.tolist(),alignmentB=db.tolist(),predictedInterceptB=None if predB is None else predB.tolist(),arrivalEstimateA=float(arrival),initialOverlap=initial,firstContacts=first,episodes=episodes,flights=flights,releaseA=a_rel,releaseB=b_rel,contactFault=contact_fault,recovered=recovered,rootDrift=drift,cleanTeammatePass=clean,valid=ok,**stats)
