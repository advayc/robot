"""Evidence-driven one bounded late-contact teacher pilot (not learning).
Uses measured relative shuttle/racket motion, actual angular Jacobian and
small motor targets. Strict original passivity, impact, net, grip and recovery
remain unchanged. No state writes, new physics, relaxed gates or CUDA.
"""
from __future__ import annotations
import argparse,hashlib,json,math
from pathlib import Path
import mujoco as mj,numpy as np
from training.humanoid_badminton.grip_probe import Grip
from training.humanoid_badminton.qualify_side_on_return import face_side,move_grip
from training.humanoid_badminton.free_racket_strike import FreeStrike
from training.humanoid_badminton.train_side_on_residual import context_bank,serial,valid_impact
from training.humanoid_table_tennis.diagnose_same_actor import SameActor

SEED_INDEPENDENT=781101;SEED_BROAD=781203;N_INDEPENDENT=6;N_BROAD=2
GOAL=np.array([.41,1.55]);MODES=('baseline','face','phase','combined')
FACE_MAX=.06;ANGLE_MAX=.12;WARP_MAX=.025;WARP_WIDTH=.08;WARP_GAIN_MAX=.65;UPWARD_TARGET=2.25

class LateFeedbackStrike(FreeStrike):
    def trial_mode(self,state,serve,params,mode):
        assert mode in MODES;self.feedback_mode=mode;self.feedback_events=[];self.contact_estimate=.352;self.previous_effective_time=-1.
        r=super().trial(state,serve,params,strict_impact=True);r['lateFeedbackMode']=mode;r['feedbackEvents']=self.feedback_events;return r
    def _drive(self,phase,prior,fingers,t,params,orientation_target=None,arm_pose_target=None,swing_profile=None):
        # All actual source actor observations and dynamics remain unchanged.
        d,m=self.d,self.m;mode=self.feedback_mode;effective=t;event=None
        if mode!='baseline' and .16<=t<=.42 and d.qvel[self.sv+2]<0:
            # Actual shuttle COM & racket stringbed world position / velocity.
            ball=d.qpos[self.sq:self.sq+3].copy();velocity=d.qvel[self.sv:self.sv+3].copy();racket=d.site_xpos[self.center].copy();actual=np.empty(6);mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_SITE,self.center,actual,0);racket_velocity=actual[3:].copy();relative=velocity-racket_velocity;delta=ball-racket;vv=float(relative@relative)
            tau=-float(delta@relative)/max(vv,1e-12);closest=float(np.linalg.norm(delta+np.clip(tau,0,.2)*relative));approaching=bool(vv>4 and 0<tau<.18 and closest<.25)
            if approaching:
                estimate=float(np.clip(t+tau,.30,.42));self.contact_estimate=.6*self.contact_estimate+.4*estimate;offset=t-self.contact_estimate
                # Target-phase only: smooth warp has zero displacement at predicted
                # contact and a positive slope near that time. This is not a
                # sim-clock change, and no physical state is overwritten.
                gain=float(np.clip((UPWARD_TARGET-racket_velocity[2])/1.5,0,WARP_GAIN_MAX));warp=float(np.clip(gain*offset*math.exp(-(offset/WARP_WIDTH)**2),-WARP_MAX,WARP_MAX)) if mode in ('phase','combined') else 0.
                effective=max(self.previous_effective_time,t+warp);event={'physicalTime':t,'estimatedTimeToContact':tau,'predictedContactTime':self.contact_estimate,'projectedClosestDistanceM':closest,'actualShuttleVelocityMps':velocity.tolist(),'actualRacketVelocityMps':racket_velocity.tolist(),'targetPhaseWarpSeconds':effective-t,'faceCorrectionRad':[0.,0.,0.]}
                if mode in ('face','combined'):
                    # Physically motivated desired normal from observed incoming
                    # velocity and a near-court outgoing target. This is only a
                    # feedback target, not an injected launch velocity. The
                    # actual collision determines all future shuttle motion.
                    incoming=velocity+tau*(np.array([0,0,-9.81])-.2*np.linalg.norm(velocity)*velocity)
                    predicted=racket+tau*racket_velocity;out=np.r_[(GOAL-predicted[:2])/.74,5.0];n=out-incoming;n=n/max(np.linalg.norm(n),1e-12)
                    observed=d.xmat[self.racket].reshape(3,3)[:,2].copy();observed*=1 if observed[2]>=0 else -1
                    diff=n-observed;diff-=observed*float(observed@diff);diff*=min(1.,ANGLE_MAX/max(np.linalg.norm(diff),1e-12))
                    J=np.zeros((3,m.nv));mj.mj_jacBody(m,d,None,J,self.wrist);axes=J[:,self.wrist_v].T;A=np.cross(axes,observed).T
                    correction=A.T@np.linalg.solve(A@A.T+.12*np.eye(3),diff);correction*=min(1.,FACE_MAX/max(np.linalg.norm(correction),1e-12));event.update({'actualRacketFaceNormal':observed.tolist(),'desiredFaceNormal':n.tolist(),'faceCorrectionRad':correction.tolist()})
        # Effective time is actuator trajectory phase only. MuJoCo remains at
        # original exact .5ms step and source actor at 50Hz.
        effective=max(self.previous_effective_time,effective);self.previous_effective_time=effective
        phase,prior=super()._drive(phase,prior,fingers,effective,params,orientation_target,arm_pose_target,swing_profile)
        if event is not None:
            for i,x in zip(self.wrist_act,event['faceCorrectionRad']):
                if x:
                    j=int(m.actuator_trnid[i,0]);d.ctrl[i]=np.clip(d.ctrl[i]+x,*m.jnt_range[j])
            self.feedback_events.append(event)
        return phase,prior

def summary(rows):
 actual=[x['result']for x in rows if x['result'] is not None];return {'requests':len(rows),'legal':sum(r['legalReturn']for r in actual),'strictActiveImpact':sum(valid_impact(r)for r in actual),'retainedRecovered':sum(r['retainedGrip']and r['recovered']for r in actual),'actualImpactPassivity':sum(r['actualImpactPassivity']for r in actual),'netOrBodyCollision':sum(r['robotNetContact']or r['racketNetContact']or r['incomingNetHit']or r['outgoingNetHit']or r['otherShuttleContactBeforeStrike']or r['otherShuttleContactAfterStrike']for r in actual),'actualFeedbackRequests':sum(bool(r.get('feedbackEvents'))for r in actual),'maxActuallyRequestedWristCorrectionRad':max([np.linalg.norm(e['faceCorrectionRad'])for r in actual for e in r.get('feedbackEvents',[])]+[0.]),'maxActuallyRequestedPhaseWarpSeconds':max([abs(e['targetPhaseWarpSeconds'])for r in actual for e in r.get('feedbackEvents',[])]+[0.])}

def better(c,b):return c['legal']>b['legal'] and c['strictActiveImpact']>=b['strictActiveImpact'] and c['retainedRecovered']>=b['retainedRecovered'] and c['actualImpactPassivity']>=b['actualImpactPassivity']

def run(e,contexts,base,mode):
 rows=[]
 for x in contexts:
  state=x['state'];r=e.trial_mode(state,x['serve'],base,mode) if state is not None else None;rows.append({'index':x['index'],'result':r});print(mode,x['index'],r and r['legalReturn'],r and r['clearanceM'],r and r['actualImpactPassivity'],r and len(r['feedbackEvents']),flush=True)
 return {'mode':mode,'summary':summary(rows),'rows':rows}

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--qualified-bank',required=True);p.add_argument('--development-contexts',required=True);p.add_argument('--outdir',required=True);a=p.parse_args();out=Path(a.outdir);out.mkdir(parents=True,exist_ok=True)
 bank=json.loads(Path(a.qualified_bank).read_text());base=bank['nominal']['activeParams'];feed={'position':bank['nominal']['coldShuttleQpos'][:3],'velocity':bank['nominal']['coldShuttleQvel'][:3]};g=Grip(a.articulated_model,a.articulated_report,a.assets);source=g.a;snap=face_side(g.prepare(.25,thumb1=0.));ref=move_grip(g,snap,[.115,.028,-.006],.24,-60);assert ref['qualifiedActualMovingGrip'];head=g.data.site('racket_center').xpos.copy();e=LateFeedbackStrike(g,a.material);assert hashlib.sha256(e.xml.encode()).hexdigest()==bank['modelSha256'];actual=e.trial_mode(g.last_measured_state,feed,base,'baseline');assert actual['legalReturn'];contact_time=actual['contactTime'];protocol={'scope':'One bounded measured late-contact teacher pilot; four prior development physical feeds only for selection, fresh independent seeds never used for development. No learned or full-game claim.','developmentModes':MODES,'developmentContexts':4,'independentSeed':SEED_INDEPENDENT,'independentContexts':N_INDEPENDENT,'broaderSeed':SEED_BROAD,'broaderContexts':N_BROAD,'goal':GOAL.tolist(),'sourceExactModelSha256':bank['modelSha256'],'physicsDt':e.dt,'halfMillisecondMaterialUnchanged':True,'maximumWristCorrectionRad':FACE_MAX,'maximumDesiredAngularErrorRad':ANGLE_MAX,'maximumTargetPhaseWarpSeconds':WARP_MAX,'maxWarpGain':WARP_GAIN_MAX,'upwardVelocityTarget':UPWARD_TARGET,'gate':'Hard actual legal increase on development without reduction of strict active impact/passivity/retained recovery. Otherwise stop immediately, preserve all negative cases. Fresh independent moderate must have legal increase and no physical regressions, broader non-regression, matched passive zero. No GPU.'};(out/'protocol.json').write_text(json.dumps(protocol,indent=2)+'\n');contexts=json.loads(Path(a.development_contexts).read_text());assert len(contexts)==4
 for x in contexts:
  if x['state'] is not None:
   for key in ('qpos','qvel','ctrl','prior'):x['state'][key]=np.asarray(x['state'][key],dtype=np.float32 if key=='prior' else None)
 development=[]
 for mode in MODES:
  development.append(run(e,contexts,base,mode));(out/'development.json').write_text(json.dumps(development,default=serial,indent=2)+'\n')
 baseline=development[0];candidates=[x for x in development[1:]if better(x['summary'],baseline['summary'])];chosen=max(candidates,key=lambda x:(x['summary']['legal'],-x['summary']['netOrBodyCollision'])) if candidates else None
 if chosen is None:
  report={'qualified':False,'reason':'No bounded evidence-driven feedback candidate improved actual development legality without physical regression; preserve original source and pause direction. No independent claim, no CUDA.','development':{x['mode']:x['summary']for x in development},'protocol':protocol};(out/'final-summary.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2),flush=True);return
 (out/'selected-before-independent.json').write_text(json.dumps({'mode':chosen['mode'],'development':chosen['summary'],'baseline':baseline['summary']},indent=2)+'\n');independent={};same=None
 try:
  for label,seed,count,scale in [('independent',SEED_INDEPENDENT,N_INDEPENDENT,2.),('broader',SEED_BROAD,N_BROAD,4.)]:
   g.a=source;ctx=context_bank(g,snap,head,feed,contact_time,seed,count,scale);(out/f'{label}-contexts.json').write_text(json.dumps(ctx,default=serial,indent=2)+'\n')
   if same is None:same=SameActor(source,str(Path(a.assets)/'velocity.onnx'))
   g.a=same;fixed=run(e,ctx,base,'baseline');active=run(e,ctx,base,chosen['mode']);passive=run(e,ctx,[0,0,0,0,0,.12,.32],'baseline');(out/f'{label}.json').write_text(json.dumps({'fixed':fixed,'active':active,'passive':passive},default=serial,indent=2)+'\n');independent[label]={'fixed':fixed['summary'],'active':active['summary'],'passive':passive['summary']}
 finally:
  if same is not None:same.close()
 i=independent['independent'];b=independent['broader'];qualified=better(i['active'],i['fixed']) and b['active']['legal']>=b['fixed']['legal'] and b['active']['strictActiveImpact']>=b['fixed']['strictActiveImpact'] and i['passive']['legal']==b['passive']['legal']==0
 report={'qualified':bool(qualified),'selected':chosen['mode'],'development':{x['mode']:x['summary']for x in development},'independent':independent,'protocol':protocol,'scope':'Physical teacher only. Actual live ONNX native independent test; actual WASM parity separately required before any UI promotion.'};(out/'final-summary.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2),flush=True)
if __name__=='__main__':main()
