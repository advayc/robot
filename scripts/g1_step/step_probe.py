"""Bounded native G1 movement research. Root/foot IK only creates joint targets.
The dynamic world is always free-base; after official reset ONLY d.ctrl is written.
"""
import json,math,sys
from pathlib import Path
import mujoco as mj
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation
P=Path(__file__).parent
ASSETS=P.parents[1]/'public/embodiments'
OUT=P.parents[1]/'.cache/g1-step-research'
OUT.mkdir(parents=True,exist_ok=True)
m=mj.MjModel.from_xml_path(str(ASSETS/'g1.xml'))
s=json.loads((ASSETS/'g1.json').read_text())
d=mj.MjData(m);k=mj.MjData(m)
home=np.array(s['home']);inds=np.array(s['qposIndices'])
act={n:i for i,n in enumerate(s['actuatorNames'])}
sides=('left','right')
leg_names=['hip_pitch','hip_roll','hip_yaw','knee','ankle_pitch','ankle_roll']
legs={side:np.array([act[f'{side}_{n}_joint'] for n in leg_names]) for side in sides}
feet={side:m.body(f'{side}_ankle_roll_link').id for side in sides}
pads={side:[m.geom(n).id for n in s['footGroups'][side]] for side in sides}
floor=m.geom('floor').id
pelvis=m.body('pelvis').id
bounds=(np.array(s['controlMin']),np.array(s['controlMax']))
def reset():
 mj.mj_resetDataKeyframe(m,d,0);d.ctrl[:]=home
 for _ in range(1500):mj.mj_step(m,d)
reset()
initial_q=d.qpos.copy();initial_root=initial_q[:3].copy()
initial_feet={side:d.xpos[feet[side]].copy() for side in sides}
initial_rot={side:d.xmat[feet[side]].reshape(3,3).copy() for side in sides}
def ik(root,targets,guess,root_rpy=(0,0,0)):
 k.qpos[:]=initial_q
 k.qpos[:3]=root
 quat=Rotation.from_euler('xyz',root_rpy).as_quat()
 k.qpos[3:7]=np.roll(quat,1)
 q=guess.copy()
 for side in sides:
  ai=legs[side]; qi=inds[ai];goal=targets[side];goal_R=initial_rot[side]
  def error(x):
   k.qpos[qi]=x;mj.mj_kinematics(m,k)
   p=k.xpos[feet[side]];R=k.xmat[feet[side]].reshape(3,3)
   return np.r_[10*(p-goal),Rotation.from_matrix(goal_R.T@R).as_rotvec(),.002*(x-q[ai])]
  opt=least_squares(error,q[ai],bounds=(bounds[0][ai]+1e-7,bounds[1][ai]-1e-7),xtol=1e-9,ftol=1e-9,gtol=1e-9,max_nfev=60)
  q[ai]=opt.x;k.qpos[qi]=opt.x
 mj.mj_forward(m,k)
 errs={side:np.linalg.norm(k.xpos[feet[side]]-targets[side]) for side in sides}
 com=k.subtree_com[pelvis].copy()
 return q,errs,com
def sample():
 groups={side:[] for side in sides};forces={side:0. for side in sides}
 for i,c in enumerate(d.contact[:d.ncon]):
  for side in sides:
   pid=c.geom1 if c.geom2==floor else c.geom2 if c.geom1==floor else -1
   if pid in pads[side]:
    groups[side].append(pid);f=np.zeros(6);mj.mj_contactForce(m,d,i,f);forces[side]+=f[0]
 return {'root':d.qpos[:3].copy(),'tilt':float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))), 'com':d.subtree_com[pelvis].copy(),
 'feet':{side:d.xpos[feet[side]].copy() for side in sides},'clearance':{side:float(min(d.geom_xpos[i,2]-m.geom_size[i,0] for i in pads[side])) for side in sides},
 'pads':{side:len(set(groups[side])) for side in sides},'forces':forces}
def run_controls(segments, detailed=False):
 reset();report=[];trace=[];max_tilt=0.;max_force=0.;minz=1.;fail=None
 for label,controls in segments:
  zero=d.time
  for i,q in enumerate(controls):
   # Only actuator controls change in the dynamic world. Exact original position/force ranges.
   if np.any(q<bounds[0]-1e-7) or np.any(q>bounds[1]+1e-7):raise ValueError('target beyond original range')
   d.ctrl[:]=q;mj.mj_step(m,d)
   tilt=float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5]))));max_tilt=max(max_tilt,tilt);max_force=max(max_force,float(np.max(np.abs(d.actuator_force))));minz=min(minz,float(d.qpos[2]))
   if not np.all(np.isfinite(d.qpos)) or d.qpos[2]<.55 or tilt>.6:
    fail=label;break
   if detailed and i%10==0:trace.append({'stage':label,'time':float(d.time),**sample()})
  report.append({'stage':label,'duration':float(d.time-zero),**sample()})
  if fail:break
 return {'report':report,'trace':trace,'peakTilt':max_tilt,'minPelvis':minz,'peakAbsoluteAppliedTorque':max_force,'failedStage':fail}
def blend(a,b,duration):
 n=round(duration/m.opt.timestep)
 t=np.arange(1,n+1)/n;blend=t**3*(10+t*(-15+6*t))
 return a[None,:]+blend[:,None]*(b-a)[None,:]
def hold(q,duration):return np.repeat(q[None,:],round(duration/m.opt.timestep),axis=0)
def jsonable(x):
 if isinstance(x,np.ndarray):return x.tolist()
 if isinstance(x,np.floating):return float(x)
 raise TypeError(type(x).__name__)
if __name__=='__main__':
 for height in [.75,.73,.71]:
  for y in [.07,.10,.12,.14]:
   q1,err,com=ik([0,0,height],initial_feet,home)
   q2,err2,com2=ik([0,y,height],initial_feet,q1)
   result=run_controls([('lower',blend(home,q1,1.5)),('lower-hold',hold(q1,.5)),('shift-left',blend(q1,q2,1.5)),('shift-hold',hold(q2,.6))])
   state=result['report'][-1]
   print('target height/y',height,y,'ik err',err2,'kin COM',np.round(com2,3),'actual root',np.round(state['root'],3),'COM',np.round(state['com'],3),'tilt',round(state['tilt'],3),'pads',state['pads'],'forces', {k:round(v,1) for k,v in state['forces'].items()},'fail',result['failedStage'],flush=True)
