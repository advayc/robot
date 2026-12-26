from pathlib import Path
import json,itertools
import mujoco as mj,numpy as np
from pathlib import Path
from training.volleyball_residual.articulated_hands import make_model,SplitActor,SRC
from training.volleyball_residual.standing_volley import smooth,update_envelope
from training.volleyball_residual.teacher import Teacher
p=Path('../robot-g1-embodiment/public/policies/unitree-g1');t=Teacher(p);xml,fingers=make_model(p);m=mj.MjModel.from_xml_string(xml);inds=np.array([[t.names.index(side+'_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')] for side in ('left','right')]);d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);c=SplitActor(m,t,fingers)
for _ in range(150):
 c.controls(d,np.zeros(3,np.float32));[mj.mj_step(m,d) for _ in range(4)]
q0=d.qpos.copy();v0=d.qvel.copy();u0=d.ctrl.copy();pr0=c.prior.copy();ph0=c.phase;qstart=d.qpos[c.q[inds]].copy();palms=[m.geom(s+'_articulated_palm').id for s in ('left','right')];tips=[[m.geom(s+'_hand_'+n+'_link_collision').id for n in ('thumb_2','index_1','middle_1')] for s in ('left','right')]
balljoint=m.joint('volleyball_free');bq=balljoint.qposadr[0];bv=balljoint.dofadr[0];ball=m.geom('volleyball').id

def drive(c,d,target,cap=5.,gain=1.,curl=0.):
 R=d.xmat[m.body('pelvis').id].reshape(3,3);err=q0[:2]-d.qpos[:2];world=np.clip(1.2*err-.2*d.qvel[:2],-.5,.5);local=R.T@np.array([*world,0.]);yaw=np.arctan2(R[1,0],R[0,0]);cmd=np.array([local[0],local[1],np.clip(-.8*yaw,-.4,.4)],np.float32);c.controls(d,cmd);base=c.prior.copy();res=np.zeros(29,np.float32);res[inds]=np.clip((target-t.default[inds])/t.scale[inds]-base[inds],-cap,cap)*gain;applied=base+res;c.prior=applied.copy();d.ctrl[c.a]=t.default+t.scale*applied
 for name,x in fingers.items():
  j=m.joint(name);v=x
  if 'index' in name or 'middle' in name:v=(1 if name.startswith('right') else -1)*curl
  elif '_thumb_2_' in name:v=(1 if name.startswith('left') else -1)*curl
  d.ctrl[m.actuator(name).id]=np.clip(v,*j.range)
def prepare(sp,roll,yaw,el,wrist=0.,wristroll=0.,cap=5,curl=0.):
 d=mj.MjData(m);d.qpos[:]=q0;d.qvel[:]=v0;d.ctrl[:]=u0;mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=pr0.copy();c.phase=ph0;target=qstart.copy();target[:,0]=sp;target[:,1]=[roll,-roll];target[:,2]=[yaw,-yaw];target[:,3]=el;target[:,4]=[wristroll,-wristroll];target[:,5]=wrist
 stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True
 for k in range(250):
  w=np.array([smooth((k+1)/150),smooth((k+1-50)/150)])[:,None];drive(c,d,qstart+(target-qstart)*w,cap,curl=curl)
  for _ in range(4):
   mj.mj_step(m,d)
   if not update_envelope(m,d,stats):ok=False;break
  if not ok:break
 h=d.geom_xpos[palms].copy();tt=d.geom_xpos[tips].copy();center=tt.mean((0,1));drift=np.linalg.norm(d.qpos[:2]-q0[:2]);ok=bool(ok and drift<.2)
 return dict(sp=sp,roll=roll,yaw=yaw,el=el,wrist=wrist,wristroll=wristroll,cap=cap,curl=curl,target=target.tolist(),actual=d.qpos[c.q[inds]].tolist(),palms=h.tolist(),tips=tt.tolist(),gap=float(np.linalg.norm(h[0]-h[1])),center=center.tolist(),rootDrift=float(drift),valid=ok,**stats),d,c
if __name__=='__main__':
 for sp,roll,el,cap in itertools.product((-.9,-1.2,-1.5,-1.8),(.2,.35),(.3,.7),(3.5,5.)):
  z,d,c=prepare(sp,roll,0.,el,cap=cap);print(json.dumps(z),flush=True)
