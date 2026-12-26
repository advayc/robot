from multi_step_probe import *
from qualify_step import reflect
from hashlib import sha256
frozen=np.load(OUT/'g1-two-step-refined-controls.npz')
second_stages=[(label,frozen[label]) for label in frozen.files]
def cold(perturb=None):
 mj.mj_resetDataKeyframe(m,d,0)
 if perturb:
  d.qpos[3:7]=np.roll(Rotation.from_euler('xyz',[perturb.get('roll',0),perturb.get('pitch',0),perturb.get('yaw',0)]).as_quat(),1)
  d.qpos[inds[act['left_knee_joint']]]+=perturb.get('leftKnee',0);d.qpos[inds[act['right_knee_joint']]]+=perturb.get('rightKnee',0)
 d.ctrl[:]=home
 for _ in range(1500):mj.mj_step(m,d)
def chain(side='right',perturb=None,trace=False):
 cold(perturb) # ONLY reset of physical dynamics
 mirror=side=='left';other='right' if mirror else 'left'
 first=[(n,np.array([reflect(x) for x in q])) for n,q in first_stages] if mirror else first_stages
 second=[(n,np.array([reflect(x) for x in q])) for n,q in second_stages] if mirror else second_stages
 a,p1=execute(side,first,trace)
 assert a['passed']
 # No mj_resetData, qpos edit, velocity edit or dynamic reset here.
 boundary_q=d.qpos.copy();boundary_v=d.qvel.copy();boundary_ctrl=d.ctrl.copy();boundary_time=float(d.time)
 boundary_feet={x:d.xpos[feet[x]].copy() for x in sides}
 b,p2=execute(other,second,trace)
 assert np.array_equal(boundary_q,p2['initialQpos']) and np.array_equal(boundary_v,p2['initialQvel'])
 assert abs(boundary_time-b['startTime'])<1e-9
 total=np.array(a['rootDisplacementM'])+np.array(b['rootDisplacementM'])
 passed=a['passed'] and b['passed'] and a['maxStanceFootSlipM']<.02 and b['maxStanceFootSlipM']<.02 and total[0]>.07 and abs(total[1])<.045
 return {'initialSwing':side,'perturb':perturb,'passed':bool(passed),'first':a,'second':b,'totalDisplacementM':total,'noResetBetweenSteps':True}, {'first':p1,'second':p2,'boundary':{'qpos':boundary_q,'qvel':boundary_v,'ctrl':boundary_ctrl,'time':boundary_time,'feet':boundary_feet}}
def serialize(stages):
 return [{'name':label,'steps':len(q),'target':q[-1].tolist()} for label,q in stages]
if __name__=='__main__':
 results=[]
 for side in ('right','left'):
  for perturb in (None,{'yaw':.005},{'roll':.004 if side=='right' else -.004},{'pitch':.004,'leftKnee':.001,'rightKnee':-.001}):
   report,proof=chain(side,perturb,trace=perturb is None)
   results.append(report)
   print('chain',json.dumps(report,default=jsonable),flush=True)
   if perturb is None:(OUT/f'g1-two-step-{side}-proof.json').write_text(json.dumps(proof,default=jsonable,indent=2))
 (OUT/'g1-two-step-validation.json').write_text(json.dumps(results,default=jsonable,indent=2))
 print('TWO STEP PASS',sum(r['passed'] for r in results),len(results),flush=True)
 nominal=results[0]
 assert all(row['passed'] for row in results), 'Do not promote an unqualified chain'
 p=Path(P.parents[1]/'public/embodiments/g1-forward-step.json')
 first_plan=json.loads(p.read_text())
 first_hash=sha256(p.read_bytes()).hexdigest()
 output={'schema':1,'kind':'g1-position-servo-two-step','modelSha256':s['xmlSha256'],'firstPlanSha256':first_hash,'actuatorNames':s['actuatorNames'],'timestep':m.opt.timestep,'settleSeconds':3,'boundaryTime':8.79,'firstSide':'right','secondSide':'left','firstStageTicks':sum(len(q) for _,q in first_stages),'secondStages':serialize(second_stages),'secondStageTicks':sum(len(q) for _,q in second_stages),'secondInitialControls':first_stages[-1][1][-1].tolist(),'nominalBoundaryQpos':json.loads((OUT/'g1-two-step-right-proof.json').read_text())['boundary']['qpos'],'nominalBoundaryFeet':json.loads((OUT/'g1-two-step-right-proof.json').read_text())['boundary']['feet'],'mirroredQualified':all(row['passed'] for row in results if row['initialSwing']=='left'),'validation':'Exact frozen native replay; both steps and continuity qualified in g1-two-step-validation.json. Mirror only if mirrored trials passed.'}
 (OUT/'g1-two-step-plan.json').write_text(json.dumps(output,indent=2))
 # Independent bounded third-step exploration; keep failures separate.
 guesses=[]
 for shift,bias in product([.079,.084,.088],[0,.015]):
  r,proof=chain('right',None,False);assert r['passed']
  args={'z':.77,'shift':shift,'swing_time':.32,'support_x':.9,'forward_bias':bias,'plant':.35,'shifthold':.05}
  third_segments,err,_=next_plan('right',**args)
  if third_segments is None:
   guesses.append({'args':args,'ikErr':err,'third':None});continue
  third,pr=execute('right',third_segments,False)
  result={'args':args,'ikErr':err,'third':third,'totalDisplacementM':np.array(r['totalDisplacementM'])+np.array(third['rootDisplacementM'])}
  guesses.append(result);print('third',json.dumps(result,default=jsonable),flush=True)
  if third['passed'] and third['maxStanceFootSlipM']<.02:
   # Preserve nominal successful control endpoints for later qualification,
   # but the two-step mode remains the independent shipped contract.
   np.savez_compressed(OUT/'g1-third-step-candidate-controls.npz',**{label:controls for label,controls in third_segments})
   (OUT/'g1-third-step-candidate.json').write_text(json.dumps(result,default=jsonable,indent=2))
   break
 (OUT/'g1-third-step-search.json').write_text(json.dumps(guesses,default=jsonable,indent=2))
