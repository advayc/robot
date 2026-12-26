"""Bounded physical, goal-conditioned residual search pilot.

This intentionally does not claim PPO or gameplay. A fixed qualified source
actor executes the 29-channel body controls, and an affine context policy
selects bounded wrist/shoulder/timing residuals. Search sees physical reward
only from fresh training contexts. Independent seed/context banks are not
used for candidate selection. Each return is a distinct measured cold feed.
"""
from __future__ import annotations
import argparse,json,hashlib,math,time
from pathlib import Path
import numpy as np
from .grip_probe import Grip
from .qualify_side_on_return import face_side,move_grip
from .free_racket_strike import FreeStrike
from training.humanoid_table_tennis.diagnose_same_actor import SameActor

TRAIN_SEED=778401; SEARCH_SEED=778402; HOLDOUT_SEED=778991; BROAD_SEED=779003
NTRAIN=4; NHOLDOUT=6; NBROAD=4; ITERATIONS=2; CANDIDATES=5
GOALS=np.array([[.30,1.48],[.52,1.62]]) # near-net opponent-court goals, selected from already qualified narrow scope
MAX_DELTA=np.array([.12,.16,.025]); ACTION_INDEX=[2,4,5]
SHAPE=(3,5); TARGET_ERROR_MISS_PENALTY=1.0

def serial(o):
 if hasattr(o,'tolist'):return o.tolist()
 if isinstance(o,np.generic):return o.item()
 raise TypeError(type(o).__name__)

def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def valid_impact(r):return bool(r and r['actualImpactPassivity'] and r['retainedGrip'] and r['recovered'] and r['valid'] and r['activePhysicalRacketContact'] and set(r['firstContactPair'] or [])=={'shuttle_cork','racket_face'} and not r['robotNetContact'] and not r['racketNetContact'])

def evaluate(r,goal):
 if r is None:return {'legal':False,'qualifiedPhysicalImpact':False,'goalErrorM':None,'penalizedErrorM':TARGET_ERROR_MISS_PENALTY}
 legal=bool(r['legalReturn']);error=float(np.linalg.norm(np.asarray(r['landing'])-goal)) if legal else None
 return {'legal':legal,'qualifiedPhysicalImpact':valid_impact(r),'goalErrorM':error,'penalizedErrorM':error if legal else TARGET_ERROR_MISS_PENALTY}

def action(w,context,goal,base):
 # Only initial measured racket-state-relative incoming positions/velocities
 # and requested target. No actual future contact, clearance or landing.
 f=np.r_[1.,(goal[0]-.41)/.11,(goal[1]-1.55)/.07,context['incomingFeatures']]
 p=np.asarray(base,dtype=float).copy();p[ACTION_INDEX]+=MAX_DELTA*np.tanh(np.asarray(w).reshape(SHAPE)@f)
 return p.tolist()

def aggregate(rows):
 x=[r['metric']for r in rows];legal=sum(r['legal']for r in x);impact=sum(r['qualifiedPhysicalImpact']for r in x);return {'requests':len(x),'legal':legal,'qualifiedPhysicalImpact':impact,'meanPenalizedGoalErrorM':float(np.mean([r['penalizedErrorM']for r in x])),'meanLegalGoalErrorM':None if not legal else float(np.mean([r['goalErrorM']for r in x if r['legal']]))}

def rank(summary):return (summary['legal'],summary['qualifiedPhysicalImpact'],-summary['meanPenalizedGoalErrorM'])

def stronger(candidate,baseline):
 return candidate['legal']>=baseline['legal'] and candidate['qualifiedPhysicalImpact']>=baseline['qualifiedPhysicalImpact'] and (candidate['legal']>baseline['legal'] or baseline['meanPenalizedGoalErrorM']-candidate['meanPenalizedGoalErrorM']>=.02)

def context_bank(g,snap,head0,basefeed,contact_time,seed,count,scale):
 rng=np.random.default_rng(seed);rows=[]
 for index in range(count):
  # All planned perturbations drawn before execution; failed grip is a real
  # denominator, never replaced by an easier context.
  center=np.array([.115,.028,-.006])+rng.uniform(-1,1,3)*np.array([.00025,.00018,.0004])*scale;twist=-60+float(rng.uniform(-.6,.6))*scale;angle=float(rng.uniform(-.25,.25))*scale
  dp=rng.uniform(-1,1,3)*np.array([.007,.006,.010])*scale;dv=rng.uniform(-1,1,3)*np.array([.045,.035,.060])*scale
  move=move_grip(g,snap,center,.24,twist,angle);state=g.last_measured_state if move['qualifiedActualMovingGrip'] else None
  if state is not None:
   head=g.data.site('racket_center').xpos.copy();serve={'position':(np.asarray(basefeed['position'])+head-head0+dp).tolist(),'velocity':(np.asarray(basefeed['velocity'])+dv).tolist()}
  else:serve=None
  # Feature scale is predeclared, not fitted to an observed heldout outcome.
  incoming=np.clip((dp+contact_time*dv)[[0,2]]/np.array([.05,.07]),-1,1)
  rows.append({'index':index,'seed':seed,'center':center,'twist':twist,'angle':angle,'incomingPositionOffset':dp,'incomingVelocityOffset':dv,'incomingFeatures':incoming,'movingGrip':move,'state':state,'serve':serve});print('physical preparation',seed,index,move['qualifiedActualMovingGrip'],flush=True)
 return rows

def run_bank(g,e,bank,w,base,label,raw):
 rows=[]
 for x in bank:
  for goal in GOALS:
   params=action(w,x,goal,base);r=e.trial(x['state'],x['serve'],params,strict_impact=True) if x['state'] is not None else None
   rows.append({'index':x['index'],'goal':goal.tolist(),'params':params,'metric':evaluate(r,goal),'result':r});print(label,x['index'],goal.tolist(),rows[-1]['metric'],flush=True)
 raw.append({'label':label,'weights':np.asarray(w).tolist(),'summary':aggregate(rows),'rows':rows});return raw[-1]

def directional(rows):
 pairs=[]
 for a,b in zip(rows[::2],rows[1::2]):
  assert a['index']==b['index']
  if a['metric']['legal'] and b['metric']['legal']:
   delta=np.asarray(b['result']['landing'])-np.asarray(a['result']['landing']);direction=(GOALS[1]-GOALS[0]);direction/=np.linalg.norm(direction);pairs.append({'index':a['index'],'signedTargetDirectionM':float(delta@direction),'goalDirectedAtLeast3Cm':float(delta@direction)>=.03})
 return {'bothLegalPairs':len(pairs),'goalDirectedAtLeast3Cm':sum(x['goalDirectedAtLeast3Cm']for x in pairs),'pairs':pairs}

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--qualified-bank',required=True);p.add_argument('--outdir',required=True);a=p.parse_args();out=Path(a.outdir);out.mkdir(parents=True,exist_ok=True)
 frozen=json.loads(Path(a.qualified_bank).read_text());base=frozen['nominal']['activeParams'];assert len(base)==10
 # Physical readiness baseline, not learned data or heldout selection.
 basefeed={'position':frozen['nominal']['coldShuttleQpos'][:3],'velocity':frozen['nominal']['coldShuttleQvel'][:3]};g=Grip(a.articulated_model,a.articulated_report,a.assets);source=g.a;snap=face_side(g.prepare(.25,thumb1=0.));reference=move_grip(g,snap,[.115,.028,-.006],.24,-60);assert reference['qualifiedActualMovingGrip'];head0=g.data.site('racket_center').xpos.copy();e=FreeStrike(g,a.material)
 assert hashlib.sha256(e.xml.encode()).hexdigest()==frozen['modelSha256'];assert digest(Path(a.assets)/'velocity.onnx')==frozen['actorSha256']
 protocol={'trainSeed':TRAIN_SEED,'searchSeed':SEARCH_SEED,'holdoutSeed':HOLDOUT_SEED,'broaderStressSeed':BROAD_SEED,'trainContexts':NTRAIN,'holdoutContexts':NHOLDOUT,'broaderContexts':NBROAD,'goals':GOALS.tolist(),'fixedBaseline':base,'actionIndices':ACTION_INDEX,'maxResidualDelta':MAX_DELTA.tolist(),'iterations':ITERATIONS,'candidatesPerIteration':CANDIDATES,'physicsDt':e.dt,'teacherTrainMinimumPhysicalImpactRequests':4,'selectionGate':'No reduction in legal or actual qualified physical impact counts; >=2cm mean penalized target-error improvement or more legal returns. Fixed iteration budget.','independentGate':'Same two quantitative criteria on fresh holdout; also no higher broad stress fail count and at least two both-legal paired requests directed >=3cm toward second target; failed gate preserves exact fixed baseline.','noResetsDuringEpisode':True,'noPaidCuda':True,'modelSha256':frozen['modelSha256'],'actorSha256':frozen['actorSha256'],'materialSha256':digest(a.material),'trainingActor':'Native source actor with exact pinned weights','holdoutActor':'Actual live ONNX Runtime WASM actor with native physics, paired baseline and learned requests'}
 (out/'protocol.json').write_text(json.dumps(protocol,indent=2)+'\n');(out/'reference-moving-grip.json').write_text(json.dumps(reference,default=serial,indent=2)+'\n')
 actual=e.trial(g.last_measured_state,basefeed,base,strict_impact=True);assert actual['legalReturn'];contact_time=actual['contactTime'];(out/'native-reference.json').write_text(json.dumps(actual,indent=2)+'\n')
 train=context_bank(g,snap,head0,basefeed,contact_time,TRAIN_SEED,NTRAIN,2.0);(out/'train-contexts.json').write_text(json.dumps(train,default=serial,indent=2)+'\n');raw=[]
 baseline=run_bank(g,e,train,np.zeros(SHAPE),base,'fixed-train',raw);(out/'train-results.json').write_text(json.dumps(raw,default=serial,indent=2)+'\n')
 if baseline['summary']['qualifiedPhysicalImpact']<4:
  (out/'final-summary.json').write_text(json.dumps({'qualified':False,'reason':'Physical teacher failed fresh moderate context minimum; no search and no GPU','baseline':baseline['summary'],'protocol':protocol},indent=2)+'\n');return
 rng=np.random.default_rng(SEARCH_SEED);winner=baseline;mean=np.zeros(SHAPE)
 for iteration in range(ITERATIONS):
  pool=[];sigma=[.35,.20][iteration]
  for j in range(CANDIDATES):
   w=np.clip(mean+rng.normal(0,sigma,SHAPE),-1.5,1.5);result=run_bank(g,e,train,w,base,f'cem-{iteration}-{j}',raw);pool.append(result);(out/'train-results.json').write_text(json.dumps(raw,default=serial,indent=2)+'\n')
   if stronger(result['summary'],baseline['summary']) and rank(result['summary'])>rank(winner['summary']):winner=result
  mean=np.mean([np.asarray(z['weights'])for z in sorted(pool,key=lambda x:rank(x['summary']),reverse=True)[:2]],axis=0)
 # Candidate selection is now final, before either independent bank is even generated.
 selected=np.asarray(winner['weights']);chosen={'trainingCandidate':winner['label'],'weights':selected.tolist(),'fixedTraining':baseline['summary'],'selectedTraining':winner['summary'],'eligibleTrainingGain':winner is not baseline};(out/'selected-before-holdout.json').write_text(json.dumps(chosen,indent=2)+'\n')
 independent={};same=None
 try:
  for label,seed,count,scale in [('holdout',HOLDOUT_SEED,NHOLDOUT,2.),('broader',BROAD_SEED,NBROAD,4.)]:
   g.a=source;bank=context_bank(g,snap,head0,basefeed,contact_time,seed,count,scale);(out/f'{label}-contexts.json').write_text(json.dumps(bank,default=serial,indent=2)+'\n')
   if same is None:same=SameActor(source,str(Path(a.assets)/'velocity.onnx'))
   g.a=same;reports=[];b=run_bank(g,e,bank,np.zeros(SHAPE),base,f'{label}-fixed',reports);c=run_bank(g,e,bank,selected,base,f'{label}-selected',reports);passive=[]
   for x in bank:
    r=e.trial(x['state'],x['serve'],[0,0,0,0,0,.12,.32],strict_impact=True) if x['state'] is not None else None;passive.append({'index':x['index'],'result':r});print(label,'passive',x['index'],bool(r and r['legalReturn']),flush=True)
   (out/f'{label}-results.json').write_text(json.dumps({'matched':reports,'passive':passive},default=serial,indent=2)+'\n');independent[label]={'fixed':b['summary'],'selected':c['summary'],'directionFixed':directional(b['rows']),'directionSelected':directional(c['rows']),'passiveLegal':sum(bool(x['result'] and x['result']['legalReturn'])for x in passive),'prepareQualified':sum(x['state'] is not None for x in bank),'plannedContexts':count}
 finally:
  if same is not None:same.close()
 narrow=independent['holdout'];broad=independent['broader'];qualified=bool(chosen['eligibleTrainingGain'] and stronger(narrow['selected'],narrow['fixed']) and broad['selected']['legal']>=broad['fixed']['legal'] and broad['selected']['qualifiedPhysicalImpact']>=broad['fixed']['qualifiedPhysicalImpact'] and narrow['directionSelected']['goalDirectedAtLeast3Cm']>=2 and narrow['passiveLegal']==broad['passiveLegal']==0)
 report={'qualifiedGoalConditionedResidual':qualified,'retainExactFixedBaseline':not qualified,'protocol':protocol,'selection':chosen,'independent':independent,'scope':'Actual physical goal-conditioned CEM search, not PPO or learned rally. If this native gate passes, separate independent exact live actor WASM parity and real browser required; no automatic promotion.'};(out/'final-summary.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2),flush=True)
if __name__=='__main__':main()
