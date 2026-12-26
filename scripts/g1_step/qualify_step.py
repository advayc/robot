from single_step_search import *
from hashlib import sha256
from scipy.spatial.transform import Rotation
args={'z':.77,'shift':.085,'lift':.035,'swing':.30}
stages,err=plan(**args);assert stages and err<1e-5
# Three extra seconds demonstrate recovery rather than stopping at an airborne instant.
stages.append(('recovered-hold',hold(stages[-1][1][-1],3.0)))
force_min=np.array(s['forceMin']);force_max=np.array(s['forceMax'])
def reflect(q):
 q=q.copy();p=q.copy()
 for side,other in [('left','right'),('right','left')]:
  for n in leg_names+['shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw']:
   sign=-1 if n in ('hip_roll','hip_yaw','ankle_roll','shoulder_roll','shoulder_yaw','wrist_roll','wrist_yaw') else 1
   p[act[f'{side}_{n}_joint']]=sign*q[act[f'{other}_{n}_joint']]
 for n in ('waist_roll','waist_yaw'):p[act[n+'_joint']]=-q[act[n+'_joint']]
 return p
def evaluate(stages,swing_side='right',perturb=None,retain_trace=False):
 stance_side='left' if swing_side=='right' else 'right'
 mj.mj_resetDataKeyframe(m,d,0)
 if perturb:
  # Perturb only the explicit reset before the stock 3s home settle.
  quat=Rotation.from_euler('xyz',[perturb.get('roll',0),perturb.get('pitch',0),perturb.get('yaw',0)]).as_quat()
  d.qpos[3:7]=np.roll(quat,1)
  d.qpos[inds[act['left_knee_joint']]]+=perturb.get('leftKnee',0)
  d.qpos[inds[act['right_knee_joint']]]+=perturb.get('rightKnee',0)
 d.ctrl[:]=home
 for _ in range(1500):mj.mj_step(m,d)
 start=sample();start_q=d.qpos.copy();start_v=d.qvel.copy()
 peaktilt=start['tilt'];minz=d.qpos[2];peakforce=0.;max_ratio=0;max_clear=-1
 unsupported=0;off=0;longest_off=0;contiguous=0;no_contact=False;ever_lifted=False;plant_seen=False
 trace=[];stage_report=[];max_stance_slip=0.;failed=None;idx=0;hold_pads=[]
 initial_foot={side:start['feet'][side].copy() for side in sides}
 for label,controls in stages:
  for q in controls:
   assert np.all(q>=bounds[0]-1e-7) and np.all(q<=bounds[1]+1e-7)
   d.ctrl[:]=q
   oldtime=float(d.time);mj.mj_step(m,d)
   assert abs(d.time-oldtime-m.opt.timestep)<1e-9
   f=d.actuator_force.copy()
   assert np.all(np.isfinite(f)) and np.all(f>=force_min-1e-3) and np.all(f<=force_max+1e-3)
   peakforce=max(peakforce,float(max(abs(f))))
   max_ratio=max(max_ratio,float(max(np.maximum(f/force_max,f/force_min))))
   cur=sample();peaktilt=max(peaktilt,cur['tilt']);minz=min(minz,cur['root'][2])
   if not np.all(np.isfinite(d.qpos)) or cur['root'][2]<.55 or cur['tilt']>.6:
    failed=label;break
   if label in ('swing-lift','swing-plant'):
    max_clear=max(max_clear,cur['clearance'][swing_side])
    max_stance_slip=max(max_stance_slip,float(np.linalg.norm(cur['feet'][stance_side][:2]-initial_foot[stance_side][:2])))
    if cur['pads'][stance_side]==0:unsupported+=1
    if cur['pads'][swing_side]==0 and cur['clearance'][swing_side]>.004 and cur['pads'][stance_side]>0:
     off+=1;contiguous+=1;longest_off=max(longest_off,contiguous);ever_lifted=True
    else:contiguous=0
    if ever_lifted and cur['pads'][swing_side]>0:plant_seen=True
   if not any(cur['pads'].values()):no_contact=True
   if label=='recovered-hold':hold_pads.append(cur['pads'].copy())
   if retain_trace and idx%10==0:trace.append({'stage':label,'t':idx*m.opt.timestep,**cur})
   idx+=1
  stage_report.append({'stage':label,**sample()})
  if failed:break
 end=sample();root_delta=end['root']-start['root'];foot_deltas={side:end['feet'][side]-start['feet'][side] for side in sides}
 # One controlled step only: intentional swing clears full sole, stance remains
 # grounded, planted foot advances, pelvis moves, and robot recovers balanced.
 passed=failed is None and peaktilt<.18 and minz>.68 and max_clear>.012 and longest_off>50 and unsupported==0 and not no_contact and plant_seen and foot_deltas[swing_side][0]>.045 and root_delta[0]>.012 and end['pads']['left']>=3 and end['pads']['right']>=3 and end['tilt']<.06 and np.linalg.norm(d.qvel[:6])<.08
 report={'side':swing_side,'perturb':perturb,'passed':bool(passed),'failedStage':failed,'peakTiltRad':peaktilt,'minPelvisM':float(minz),'peakAppliedTorqueNm':peakforce,'maxActuatorLimitFraction':max_ratio,'maxSwingFullSoleClearanceM':max_clear,'unsupportedStanceTicksDuringSwing':unsupported,'fullyAirborneTicksNever':not no_contact,'swingOffGroundTicks':off,'longestUninterruptedSupportedLiftS':longest_off*m.opt.timestep,'swingPlantedAgain':plant_seen,'maxStanceFootSlipM':max_stance_slip,'rootDisplacementM':root_delta,'footDisplacementsM':foot_deltas,'endPads':end['pads'],'endTiltRad':end['tilt'],'endRootVelocityNorm':float(np.linalg.norm(d.qvel[:6])),'simulatedDurationS':idx*m.opt.timestep,'lastHoldBothGrounded':bool(hold_pads and all(p['left']>0 and p['right']>0 for p in hold_pads))}
 return report,{'initialQpos':start_q,'initialQvel':start_v,'finalQpos':d.qpos.copy(),'finalQvel':d.qvel.copy(),'stageReport':stage_report,'trace':trace}
if __name__=='__main__':
 results=[]
 for label,sequence,side in [('right',stages,'right'),('left',[(label,np.array([reflect(q) for q in controls])) for label,controls in stages],'left')]:
  for perturb in (None,{'yaw':.005}, {'roll':.004 if side=='right' else -.004}, {'pitch':.004,'leftKnee':.001,'rightKnee':-.001}):
   report,proof=evaluate(sequence,side,perturb,retain_trace=perturb is None)
   print(json.dumps(report,default=jsonable),flush=True);results.append(report)
   if perturb is None:(OUT/f'g1-{side}-step-native-proof.json').write_text(json.dumps(proof,default=jsonable,indent=2))
 (OUT/'g1-step-validation.json').write_text(json.dumps(results,default=jsonable,indent=2))
 selected=[r for r in results if r['passed']]
 print('PASS',len(selected),'of',len(results),flush=True)
 controller={'schema':1,'kind':'g1-position-servo-single-step','modelSha256':s['xmlSha256'],'actuatorNames':s['actuatorNames'],'timestep':m.opt.timestep,'initialHomeControls':home.tolist(),'settleSeconds':3,'controls':'position radians; quintic interpolation from previous target to endpoint; original actuator bounds','stages':[{'name':label,'steps':len(q),'target':q[-1].tolist()} for label,q in stages], 'mirrorRule':'swap left/right arm+leg actuator names; negate hip_roll hip_yaw ankle_roll shoulder_roll shoulder_yaw wrist_roll wrist_yaw and waist_roll waist_yaw','plan':args,'validation':'See g1-step-validation.json; flat-floor one step only, not continuous locomotion or learned policy.'}
 (OUT/'g1-forward-step.json').write_text(json.dumps(controller,indent=2))
