from step_probe import *
from itertools import product
seed=home.copy()
for side in sides:
 for n,v in [('hip_pitch',-.32),('knee',.64),('ankle_pitch',-.32)]:seed[act[f'{side}_{n}_joint']]=v
def plan(z=.77,shift=.085,lift=.03,stride=.07,swing=.35,plant=.42,shifthold=.12,sy=0,dr=0):
 targets={side:v.copy() for side,v in initial_feet.items()};q0=home
 stages=[];errors=[]
 def go(label,root,feet,duration,guess=None):
  nonlocal q0
  q,e,com=ik(root,feet,q0 if guess is None else guess)
  errors.extend(e.values());stages.append((label,blend(q0,q,duration)));q0=q
 def wait(label,t):
  if t>0:stages.append((label,hold(q0,t)))
 go('lower',[0,0,z],targets,1.2,seed);wait('lower-settle',.3)
 go('shift',[0,shift,z],targets,1.0);wait('shift-settle',shifthold)
 mid={side:v.copy() for side,v in targets.items()};mid['right']+=np.array([stride*.58,sy*.58,lift])
 go('swing-lift',[stride*.10,shift,z],mid,swing)
 end={side:v.copy() for side,v in targets.items()};end['right']+=np.array([stride,sy,0])
 go('swing-plant',[stride*.35,shift*.50,z],end,plant)
 go('center',[stride*.5,0,z],end,.65)
 go('recover',[stride*.5,0,.784],end,.8);wait('recover-hold',1.0)
 if max(errors)>.004:return None,max(errors)
 return stages,max(errors)
def measure(result):
 trace=result['trace'];end=result['report'][-1];span=[t for t in trace if t['stage'] in ('swing-lift','swing-plant')];off=[t for t in span if t['pads']['right']==0 and t['clearance']['right']>.004 and t['pads']['left']>0]
 return {'peakTilt':result['peakTilt'],'minPelvis':result['minPelvis'],'failed':result['failedStage'],'liftClearance':max(t['clearance']['right'] for t in span) if span else -1,'offGroundSamples':len(off),'stanceAllSwing':all(t['pads']['left']>0 for t in span),'endPads':end['pads'],'endRoot':end['root'].tolist(),'endFeet':{side:(end['feet'][side]-initial_feet[side]).tolist() for side in sides},'finalTilt':end['tilt'],'finalClearance':end['clearance']}
if __name__=='__main__':
 out=[];best=None
 for z,shift,lift,swing in product([.77,.75],[.075,.085,.095],[.020,.035],[.30,.48]):
  args=dict(z=z,shift=shift,lift=lift,swing=swing)
  stages,err=plan(**args)
  if stages is None:continue
  result=run_controls(stages,True);a=measure(result);a['args']=args;a['ikErr']=err
  out.append(a)
  # prioritize actually supported lift, upright grounded recovery, physical stride.
  score=(a['failed'] is None)*10+(a['endPads']['left']>0 and a['endPads']['right']>0)*4+a['stanceAllSwing']*3+min(a['offGroundSamples'],10)*.1-4*a['peakTilt']+min(a['endFeet']['right'][0],.1)*8-abs(a['endFeet']['left'][0])*5-abs(a['endRoot'][1])*5
  a['score']=score
  print(json.dumps(a),flush=True)
  if best is None or score>best[0]:
   best=(score,a,result,stages)
 outpath=OUT/'single-step-search.json';outpath.write_text(json.dumps(out,indent=2))
 if best:
  score,a,result,stages=best
  print('BEST',json.dumps(a),flush=True)
  (OUT/'single-step-best-trace.json').write_text(json.dumps(result,default=jsonable,indent=2))
  np.savez_compressed(OUT/'single-step-best-controls.npz',**{label:controls for label,controls in stages})
