from pathlib import Path
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_flat_pose.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];SplitActor=s['SplitActor'];fingers=s['fingers'];drive=s['drive'];smooth=s['smooth'];inds=s['inds'];ready,d,c=s['prepare'](-1.6,.2,.4,5.,False,False,True,1.1,.2);q=d.qpos.copy();v=d.qvel.copy();u=d.ctrl.copy();pr=c.prior.copy();phase=c.phase;origin=np.asarray(ready['palms'][1]);palm=m.geom('right_articulated_palm').id;wrist=m.body('right_wrist_yaw_link').id;origR=d.xmat[wrist].reshape(3,3).copy();fixedR=np.array([[1,0,0],[0,0,1],[0,-1,0]],float);print('PREP',json.dumps(ready),flush=True)

def orient_err(R,goal):return .5*sum(np.cross(R[:,i],goal[:,i]) for i in range(3))
def reference(d,c,pos,rot,w=.17):
 scratch=mj.MjData(m);scratch.qpos[:]=d.qpos;mj.mj_forward(m,scratch);ids=inds[1];qi=c.q[ids];vi=c.v[ids]
 for _ in range(9):
  p=scratch.geom_xpos[palm];R=scratch.xmat[wrist].reshape(3,3);err=np.concatenate([pos-p,w*orient_err(R,rot)]);jp=np.zeros((3,m.nv));jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,scratch,jp,jr,palm);J=np.concatenate([jp[:,vi],w*jr[:,vi]],axis=0);delta=J.T@np.linalg.solve(J@J.T+.0015*np.eye(6),err)
  scratch.qpos[qi]+=np.clip(delta,-.18,.18)
  for ix,n in zip(qi,ids):scratch.qpos[ix]=np.clip(scratch.qpos[ix],*m.joint(t.names[n]).range)
  mj.mj_forward(m,scratch)
 return scratch.qpos[qi].copy()

def prepare(dx,dy,dz,flat,cap):
 d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=pr.copy();c.phase=phase;goal=origin+[dx,dy,dz];R=fixedR if flat else origR;stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True
 for k in range(150):
  target=np.asarray(ready['target']).copy();target[1]=reference(d,c,origin+(goal-origin)*smooth((k+1)/75),R);drive(c,d,target,cap,False,False,True)
  for _ in range(4):
   mj.mj_step(m,d)
   if not s['s']['update_envelope'](m,d,stats):ok=False;break
  if not ok:break
 pos=d.geom_xpos[palm].copy();normal=d.xmat[wrist].reshape(3,3)[:,1].copy();drift=float(np.linalg.norm(d.qpos[:2]-q[:2]));ok=bool(ok and drift<.2)
 return dict(offset=[dx,dy,dz],flat=flat,cap=cap,palmGoal=goal.tolist(),palmActual=pos.tolist(),palmNormal=normal.tolist(),positionError=float(np.linalg.norm(pos-goal)),normalError=float(np.linalg.norm(normal-R[:,1])),rootDrift=drift,valid=ok,**stats),d,c
if __name__=='__main__':
 for dx,dy,dz,flat,cap in itertools.product((0.,),(-.05,0.,.05),(-.05,.05,.15),(False,True),(5.,)):
  z,d,c=prepare(dx,dy,dz,flat,cap);print(json.dumps(z),flush=True)
