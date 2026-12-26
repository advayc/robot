from chain_qualify import *
frozen3=np.load(OUT/'g1-third-step-candidate-controls.npz')
third_stages=[(name,frozen3[name]) for name in frozen3.files]
results=[]
for side in ('right','left'):
 for perturb in (None,{'yaw':.005},{'roll':.004 if side=='right' else -.004},{'pitch':.004,'leftKnee':.001,'rightKnee':-.001}):
  two,proof=chain(side,perturb,False)
  assert two['passed']
  # The dynamic model continues directly at the second recovered state.
  before=d.qpos.copy();velocity=d.qvel.copy();time=float(d.time)
  segments=third_stages if side=='right' else [(label,np.array([reflect(q) for q in controls])) for label,controls in third_stages]
  third,p=execute(side,segments,True if perturb is None else False)
  assert np.array_equal(before,p['initialQpos']) and np.array_equal(velocity,p['initialQvel']) and abs(time-third['startTime'])<1e-9
  total=np.array(two['totalDisplacementM'])+np.array(third['rootDisplacementM'])
  passed=bool(third['passed'] and third['maxStanceFootSlipM']<.02 and total[0]>.09 and abs(total[1])<.045)
  r={'initialSwing':side,'perturb':perturb,'passed':passed,'firstTwo':two,'third':third,'totalDisplacementM':total,'noResetBetweenSteps':True}
  results.append(r);print('thirdchain',json.dumps(r,default=jsonable),flush=True)
  if perturb is None:(OUT/f'g1-three-step-{side}-proof.json').write_text(json.dumps(p,default=jsonable,indent=2))
(OUT/'g1-three-step-validation.json').write_text(json.dumps(results,default=jsonable,indent=2))
print('THREE STEP PASS',sum(r['passed'] for r in results),len(results),flush=True)
