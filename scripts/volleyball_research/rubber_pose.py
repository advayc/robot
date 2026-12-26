from pathlib import Path
import os
import itertools,json
import mujoco as mj,numpy as np
from pathlib import Path
from training.volleyball_residual.standing_volley import scaled_model,smooth,update_envelope
from training.volleyball_residual.teacher import Teacher,Controller
p=Path(os.environ.get('ROBOT_G1_POLICY_DIR','public/policies/unitree-g1'));t=Teacher(p);m=mj.MjModel.from_xml_string(scaled_model(p));inds=np.array([[t.names.index(side+'_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')] for side in ('left','right')]);d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);c=Controller(t,m)
for _ in range(150):
 c.controls(d,np.zeros(3,np.float32));[mj.mj_step(m,d) for _ in range(4)]
q0=d.qpos.copy();v0=d.qvel.copy();u0=d.ctrl.copy();pr0=c.previous.copy();ph0=c.phase;qstart=d.qpos[c.q[inds]].copy();handids=[m.geom(s+'_hand_collision').id for s in ('left','right')];hulls=[m.geom(s+'_rubber_hand_contact').id for s in ('left','right')]
print('JOINTS',[(n,m.joint(n).range.tolist()) for n in [t.names[i] for i in inds.flatten()]],flush=True)
def drive(c,d,target,cap=5.,gain=1):
 _,base,_=c.controls(d,np.zeros(3,np.float32));res=np.zeros(29,np.float32);res[inds]=np.clip((target-t.default[inds])/t.scale[inds]-base[inds],-cap,cap)*gain;applied=base+res;c.previous=applied.copy();d.ctrl[:]=(t.default+t.scale*applied)[c.trn]
def prepare(sp,roll,yaw,el,wrist=0.,wristroll=0.,cap=5):
 d=mj.MjData(m);d.qpos[:]=q0;d.qvel[:]=v0;d.ctrl[:]=u0;mj.mj_forward(m,d);c=Controller(t,m);c.previous=pr0.copy();c.phase=ph0;target=qstart.copy();target[:,0]=sp;target[:,1]=[roll,-roll];target[:,2]=[yaw,-yaw];target[:,3]=el;target[:,4]=[wristroll,-wristroll];target[:,5]=wrist
 stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True
 for k in range(150):
  drive(c,d,qstart+(target-qstart)*smooth((k+1)/75),cap)
  for _ in range(4):
   mj.mj_step(m,d)
   if not update_envelope(m,d,stats):ok=False;break
  if not ok:break
 h=d.geom_xpos[handids].copy();rh=d.geom_xpos[hulls].copy();r=d.geom_xmat[hulls].reshape(2,3,3).copy()
 return dict(sp=sp,roll=roll,yaw=yaw,el=el,wrist=wrist,wristroll=wristroll,cap=cap,target=target.tolist(),actual=d.qpos[c.q[inds]].tolist(),hands=h.tolist(),hulls=rh.tolist(),hullRot=r.tolist(),gap=float(np.linalg.norm(h[0]-h[1])),center=h.mean(0).tolist(),valid=ok,**stats),d,c
if __name__=='__main__':
 for sp,roll,yaw,el in itertools.product((-1.2,-1.8,-2.4),(-.25,0.,.25),(-.6,0.,.6),(.7,1.3)):
  z,d,c=prepare(sp,roll,yaw,el);print(json.dumps(z),flush=True)
