from pathlib import Path
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_pose_sequential.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];SplitActor=s['SplitActor'];fingers=s['fingers'];inds=s['inds'];q0=s['q0'];v0=s['v0'];u0=s['u0'];pr0=s['pr0'];ph0=s['ph0'];qstart=s['qstart'];palms=s['palms'];tips=s['tips'];smooth=s['smooth'];zero=np.zeros(3,np.float32)

def drive(c,d,target,cap,gcomp,feedback,one):
 cmd=zero
 if feedback:
  R=d.xmat[m.body('pelvis').id].reshape(3,3);err=q0[:2]-d.qpos[:2];world=np.clip(1.2*err-.2*d.qvel[:2],-.4,.4);local=R.T@np.array([*world,0.]);yaw=np.arctan2(R[1,0],R[0,0]);cmd=np.array([local[0],local[1],np.clip(-.8*yaw,-.3,.3)],np.float32)
 c.controls(d,cmd);base=c.prior.copy();res=np.zeros(29,np.float32);idx=inds[1] if one else inds
 aim=target[1] if one else target
 if gcomp:
  # Inverse-dynamics bias is converted to position-servo feedforward,
  # never applied as external force or state teleport.
  ff=np.clip(d.qfrc_bias[c.v[idx]],-np.max(np.abs(m.actuator_forcerange[c.a[idx]]),axis=-1)*.6,np.max(np.abs(m.actuator_forcerange[c.a[idx]]),axis=-1)*.6)/t.kp[idx];aim=aim+ff
 res[idx]=np.clip((aim-t.default[idx])/t.scale[idx]-base[idx],-cap,cap);applied=base+res;c.prior=applied.copy();d.ctrl[c.a]=t.default+t.scale*applied

def prepare(sp,roll,el,cap,gcomp,feedback,one,wristroll=.8,wristpitch=.5):
 d=mj.MjData(m);d.qpos[:]=q0;d.qvel[:]=v0;d.ctrl[:]=u0;mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=pr0.copy();c.phase=ph0;target=qstart.copy();target[:,0]=sp;target[:,1]=[roll,-roll];target[:,2]=0.;target[:,3]=el;target[:,4]=[wristroll,-wristroll];target[:,5]=wristpitch
 stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;support=0
 for k in range(250):
  w=np.array([smooth((k+1)/150),smooth((k+1-50)/150)])[:,None];drive(c,d,qstart+(target-qstart)*w,cap,gcomp,feedback,one)
  for _ in range(4):
   mj.mj_step(m,d)
   if not s['update_envelope'](m,d,stats):ok=False;break
  if not ok:break
 h=d.geom_xpos[palms].copy();tt=d.geom_xpos[tips].copy();center=tt.mean((0,1));drift=np.linalg.norm(d.qpos[:2]-q0[:2]);ok=bool(ok and drift<.2)
 return dict(sp=sp,roll=roll,el=el,wristroll=wristroll,wristpitch=wristpitch,palmNormal=d.xmat[m.body('right_wrist_yaw_link').id].reshape(3,3)[:,1].tolist(),cap=cap,gcomp=gcomp,feedback=feedback,one=one,target=target.tolist(),actual=d.qpos[c.q[inds]].tolist(),palms=h.tolist(),tips=tt.tolist(),center=center.tolist(),rootDrift=float(drift),valid=ok,**stats),d,c
if __name__=='__main__':
 for sp,el,wristroll,wristpitch in itertools.product((-1.6,-1.8,-2.),(.4,),(.7,1.1,1.5),(.2,.5,.8)):
  z,d,c=prepare(sp,.2,el,5.,False,False,True,wristroll,wristpitch);print(json.dumps(z),flush=True)
