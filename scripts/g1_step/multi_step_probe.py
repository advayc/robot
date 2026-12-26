"""Bounded consecutive G1 step research; one official reset per entire chain.

Each later trajectory is derived from actual settled feet and root geometry.
Any root position used in IK is written only to the separate kinematic MjData.
The dynamic model d receives only its original position-servo controls.
"""
from qualify_step import stages as first_stages
from step_probe import *
from itertools import product
force_min=np.array(s['forceMin']);force_max=np.array(s['forceMax'])
def measured_ik(root,targets,rotations,guess,reference,yaw):
 k.qpos[:]=reference
 k.qpos[:3]=root
 k.qpos[3:7]=np.roll(Rotation.from_euler('z',yaw).as_quat(),1)
 q=guess.copy()
 for side in sides:
  ai=legs[side];qi=inds[ai];goal=targets[side];goal_R=rotations[side]
  def error(x):
   k.qpos[qi]=x;mj.mj_kinematics(m,k)
   p=k.xpos[feet[side]];R=k.xmat[feet[side]].reshape(3,3)
   return np.r_[10*(p-goal),Rotation.from_matrix(goal_R.T@R).as_rotvec(),.002*(x-q[ai])]
  opt=least_squares(error,q[ai],bounds=(bounds[0][ai]+1e-7,bounds[1][ai]-1e-7),xtol=1e-9,ftol=1e-9,gtol=1e-9,max_nfev=65)
  q[ai]=opt.x;k.qpos[qi]=opt.x
 mj.mj_forward(m,k)
 return q,max(np.linalg.norm(k.xpos[feet[side]]-targets[side]) for side in sides)

def next_plan(swing,z=.77,shift=.085,lift=.035,stride=.07,swing_time=.30,plant=.42,shifthold=.12,support_x=.35,recover_hold=3.0,side_step=0,forward_bias=0):
 stance='left' if swing=='right' else 'right';sign=1 if stance=='left' else -1
 reference=d.qpos.copy();start=sample()
 targets={side:start['feet'][side].copy() for side in sides}
 midpoint=(targets['left']+targets['right'])/2
 root_yaw=Rotation.from_quat(np.roll(reference[3:7],-1)).as_euler('xyz')[2]
 rotations={side:Rotation.from_euler('z',Rotation.from_matrix(d.xmat[feet[side]].reshape(3,3)).as_euler('xyz')[2]).as_matrix() for side in sides}
 guess=d.ctrl.copy()
 segments=[];err=[]
 # Positive forward is global +X in this flat-floor reference setup.
 support_shift_x=midpoint[0]+support_x*(targets[stance][0]-midpoint[0])
 shift_y=midpoint[1]+sign*shift
 def go(label,root,goals,duration):
  nonlocal guess
  q,e=measured_ik(root,goals,rotations,guess,reference,root_yaw)
  err.append(e);segments.append((label,blend(guess,q,duration)));guess=q
 def wait(label,t):
  if t>0:segments.append((label,hold(guess,t)))
 go('lower',[midpoint[0],midpoint[1],z],targets,1.2);wait('lower-settle',.3)
 go('shift',[support_shift_x,shift_y,z],targets,1.0);wait('shift-settle',shifthold)
 mid={side:v.copy() for side,v in targets.items()};mid[swing]+=np.array([stride*.58,side_step*.58,lift])
 go('swing-lift',[support_shift_x+stride*.08,shift_y,z],mid,swing_time)
 end={side:v.copy() for side,v in targets.items()};end[swing]+=np.array([stride,side_step,0])
 endmid=(end['left']+end['right'])/2
 go('swing-plant',[max(support_shift_x,midpoint[0]+stride*.35+forward_bias*.5),midpoint[1]+sign*shift*.50,z],end,plant)
 go('center',[endmid[0]+forward_bias,endmid[1],z],end,.65)
 go('recover',[endmid[0]+forward_bias,endmid[1],.784],end,.8)
 wait('recover-hold',1.0);wait('recovered-hold',recover_hold)
 return (segments,max(err),start) if max(err)<.004 else (None,max(err),start)

def execute(swing,segments,retain_trace=False):
 stance='left' if swing=='right' else 'right'
 start=sample();startq=d.qpos.copy();startv=d.qvel.copy();t0=float(d.time)
 peaktilt=start['tilt'];minz=start['root'][2];max_ratio=0.;peakforce=0.;max_clear=-1.
 off=0;continuous=0;longest=0;unsupported=0;all_airborne=0;lifted=False;planted=False
 max_stance_slip=0.;bad=None;idx=0;trace=[];reports=[];hold_both=True
 for label,controls in segments:
  for q in controls:
   if not (np.all(q>=bounds[0]-1e-7) and np.all(q<=bounds[1]+1e-7)):raise ValueError('invalid target')
   oldtime=float(d.time)
   d.ctrl[:]=q;mj.mj_step(m,d)
   assert abs(d.time-oldtime-m.opt.timestep)<1e-9
   f=d.actuator_force.copy()
   assert np.all(np.isfinite(f)) and np.all(f>=force_min-1e-3) and np.all(f<=force_max+1e-3)
   peakforce=max(peakforce,float(max(abs(f))));max_ratio=max(max_ratio,float(max(np.maximum(f/force_max,f/force_min))))
   cur=sample();peaktilt=max(peaktilt,cur['tilt']);minz=min(minz,cur['root'][2])
   if not np.all(np.isfinite(d.qpos)) or cur['root'][2]<.60 or cur['tilt']>.45:
    bad=label;break
   if not any(cur['pads'].values()):all_airborne+=1
   if label in ('swing-lift','swing-plant'):
    max_clear=max(max_clear,cur['clearance'][swing])
    if cur['pads'][stance]==0:unsupported+=1
    if cur['pads'][swing]==0 and cur['clearance'][swing]>.004 and cur['pads'][stance]>0:
     off+=1;continuous+=1;longest=max(longest,continuous);lifted=True
    else:continuous=0
    if lifted and cur['pads'][swing]>0:planted=True
    max_stance_slip=max(max_stance_slip,float(np.linalg.norm(cur['feet'][stance][:2]-start['feet'][stance][:2])))
   if label=='recovered-hold' and not (cur['pads']['left'] and cur['pads']['right']):hold_both=False
   if retain_trace and idx%10==0:trace.append({'stage':label,'time':float(d.time),**cur})
   idx+=1
  reports.append({'stage':label,**sample()})
  if bad:break
 end=sample();root_delta=end['root']-start['root'];feet_delta={side:end['feet'][side]-start['feet'][side] for side in sides}
 passed=bad is None and peaktilt<.18 and minz>.68 and max_clear>.012 and longest>50 and unsupported==0 and all_airborne==0 and planted and feet_delta[swing][0]>.045 and root_delta[0]>.012 and end['pads']['left']>=3 and end['pads']['right']>=3 and end['tilt']<.06 and np.linalg.norm(d.qvel[:6])<.08 and hold_both
 metrics={'swing':swing,'passed':bool(passed),'failureStage':bad,'startTime':t0,'endTime':float(d.time),'peakTiltRad':peaktilt,'minPelvisM':float(minz),'peakAppliedTorqueNm':peakforce,'maxActuatorLimitFraction':max_ratio,'maxSwingFullSoleClearanceM':max_clear,'unsupportedStanceTicks':unsupported,'allAirborneTicks':all_airborne,'longestUninterruptedSupportedLiftS':longest*m.opt.timestep,'swingPlantedAgain':planted,'maxStanceFootSlipM':max_stance_slip,'rootDisplacementM':root_delta,'footDisplacementsM':feet_delta,'endPads':end['pads'],'endTiltRad':end['tilt'],'endRootVelocityNorm':float(np.linalg.norm(d.qvel[:6])),'durationS':idx*m.opt.timestep,'recoveryBothGrounded':hold_both}
 proof={'initialQpos':startq,'initialQvel':startv,'finalQpos':d.qpos.copy(),'finalQvel':d.qvel.copy(),'reports':reports,'trace':trace}
 return metrics,proof

def trial(args,trace=False):
 reset() # ONLY reset of the physical model in this entire two-step chain.
 first,proof1=execute('right',first_stages,trace)
 assert first['passed'],'Previously verified step no longer passes'
 segments,err,_=next_plan('left',**args)
 if segments is None:return {'first':first,'ikError':err,'params':args,'second':None}, None, None
 second,proof2=execute('left',segments,trace)
 total=np.array(first['rootDisplacementM'])+np.array(second['rootDisplacementM'])
 return {'first':first,'second':second,'params':args,'ikError':err,'totalRootDisplacementM':total}, [proof1,proof2], segments

def score(t):
 a=t['second']
 if a is None:return -1e3
 return 15*a['passed']+4*(a['failureStage'] is None)+2*(a['endPads']['left']>0 and a['endPads']['right']>0)+2*(a['unsupportedStanceTicks']==0)+min(a['longestUninterruptedSupportedLiftS'],.4)*2-4*a['peakTiltRad']+min(a['footDisplacementsM']['left'][0],.15)*8-abs(a['rootDisplacementM'][1])*3
if __name__=='__main__':
 out=[];best=None
 for z,shift,swing_time in product([.77,.76],[.070,.080,.085,.09],[.30,.42]):
  args={'z':z,'shift':shift,'swing_time':swing_time}
  t,pr,ss=trial(args);a=t['second'];sc=score(t)
  out.append({'args':args,'score':sc,'firstPassed':t['first']['passed'],'second':a,'totalRootDisplacementM':t.get('totalRootDisplacementM')})
  print('trial',json.dumps(out[-1],default=jsonable),flush=True)
  if best is None or sc>best[0]:best=(sc,args,t)
 (OUT/'g1-consecutive-search.json').write_text(json.dumps(out,default=jsonable,indent=2))
 if best:
  sc,args,t=best
  # Replay exact chosen parameters from a single fresh reset, logging both steps.
  t,proof,segments=trial(args,True)
  (OUT/'g1-two-step-best.json').write_text(json.dumps(t,default=jsonable,indent=2))
  (OUT/'g1-two-step-proof.json').write_text(json.dumps(proof,default=jsonable,indent=2))
  if segments:
   np.savez_compressed(OUT/'g1-two-step-second-controls.npz',**{label:controls for label,controls in segments})
  print('BEST',json.dumps(t,default=jsonable),flush=True)
