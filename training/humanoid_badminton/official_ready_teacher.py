"""Analytic measured joint feedback teacher for staged official racket readiness.

Original locomotion actor receives exact ABI and actual robot observations.
The right-arm residual targets a fractional posture with measured joint
tracking correction. No direct root/body/ball changes, no learned claim.
The teacher must itself pass independent movement+posture gates before data
is used to initialize a neural residual.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv,DEFAULT_ASSETS,ACTOR_SHA,MODEL_SHA
from .env import cubic,digest

def teacher_action(e,gain=.5,ramp=.8,counterbalance=0.,blend=.6):
    if e.data.time<5.5:return np.zeros(29)
    cmd=e._target_command();phase=(e.phase+.02/.6)%1
    base=e.actor.default+e.actor.scale*e.actor(e._base_obs(cmd,phase))
    progress=cubic((e.data.time-5.5)/ramp)
    desired=e.actor.default[e.right]+progress*(e.right_goal-e.actor.default[e.right])
    actual=e.data.qpos[e.qadr[e.right]]
    target=desired+gain*(desired-actual)
    action=np.zeros(29)
    action[e.right]=blend*(target-base[e.right])/e.strength[e.right]
    # Stabilizing non-racket arm mirrors the posture increment, bounded by
    # original motor limits. No fictitious ground reaction or root constraints.
    mirror=np.array([1,-1,-1,1,-1,1,-1])
    left=e.actor.default[e.left]+counterbalance*progress*(e.right_goal-e.actor.default[e.right])*mirror
    left_actual=e.data.qpos[e.qadr[e.left]]
    left_target=left+gain*(left-left_actual)
    if counterbalance>0:action[e.left]=blend*(left_target-base[e.left])/e.strength[e.left]
    return np.clip(action,-1,1)

def run(assets,seed,frac,gain,ramp=.8,counterbalance=0.,blend=.6,record=False):
    e=OfficialResidualEnv(assets,stage='ready',seed=seed,ready_fraction=frac)
    o,_=e.reset(seed=seed);trace=[]
    for _ in range(400):
        a=teacher_action(e,gain,ramp,counterbalance,blend)
        if record:trace.append({'obs':o.tolist(),'action':a.tolist()})
        o,reward,ter,trunc,info=e.step(a)
        if ter or trunc:break
    qualified=bool(info['valid'] and not info['fell'] and not info['outside'] and info['recovered'] and info['time']>=7.99 and info['arm_mean_absolute_error_rad']<=max(.06,min(.15,.6*frac)) and info['target_distance_m']<=.30 and abs(info['heading_rad'])<=.35)
    return {'seed':seed,'fraction':frac,'gain':gain,'ramp':ramp,'counterbalance':counterbalance,'blend':blend,'qualified':qualified,'result':info,**({'trace':trace} if record else {})}

def main():
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--output',required=True)
    p.add_argument('--previous-teacher-report');p.add_argument('--fraction',type=float,default=.10);p.add_argument('--train-seed',type=int,default=744321);p.add_argument('--eval-seed',type=int,default=773134)
    a=p.parse_args()
    if not 0<a.fraction<=1 or a.train_seed==a.eval_seed:raise ValueError('Explicit fraction and independent seeds')
    if a.fraction>.1000001:
        previous=json.loads(Path(a.previous_teacher_report).read_text()) if a.previous_teacher_report else None
        if not previous or not previous.get('teacherQualified') or previous.get('controlABI')!='v3-walk-settle-arm-curriculum' or not 0<a.fraction-previous.get('readyFraction',0)<=.1000001:
            raise ValueError('Larger fraction requires immediately preceding physically qualified teacher')
    rng=np.random.default_rng(a.train_seed);seeds=rng.integers(2**31,size=4).tolist()
    gains=[(.5,0.,.35),(.5,0.,.6),(.5,0.,1.),(.8,.5,.6)];rows=[];rank=[]
    for g,balance,blend in gains:
        rs=[run(a.assets,s,a.fraction,g,counterbalance=balance,blend=blend) for s in seeds];rows.extend(rs)
        passed=sum(x['qualified'] for x in rs);error=float(np.mean([x['result']['arm_mean_absolute_error_rad'] for x in rs]))
        rank.append((passed,-error,g,balance,blend))
        print('TRAIN',g,balance,blend,passed,len(rs),error,flush=True)
    rank.sort(reverse=True);chosen=rank[0][2];balance=rank[0][3];blend=rank[0][4]
    rng=np.random.default_rng(a.eval_seed);out=[]
    for s in rng.integers(2**31,size=8).tolist():
        r=run(a.assets,s,a.fraction,chosen,counterbalance=balance,blend=blend);out.append(r);print('INDEPENDENT',r['qualified'],r['result']['arm_mean_absolute_error_rad'],r['result']['recovered'],flush=True)
    model=OfficialResidualEnv(a.assets,stage='ready')
    passed=sum(x['qualified'] for x in out)
    report={'schemaVersion':1,'officialActorSha256':ACTOR_SHA,'officialModelSha256':MODEL_SHA,'sportsSourceSha256':digest(),'modifiedSportsModelSha256':hashlib.sha256(model.xml.encode()).hexdigest(),
            'readyFraction':a.fraction,'trainSeed':a.train_seed,'evalSeed':a.eval_seed,'training':rows,'selectedGain':chosen,'selectedCounterbalance':balance,'selectedBlend':blend,'controlABI':'v3-walk-settle-arm-curriculum','independent':out,
            'independentQualified':passed,'teacherQualified':passed>=7,
            'scope':'Analytic measured arm tracking residual over exact externally pretrained locomotion actor; actual physical ready posture/movement, no sports contact claim.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('GATE',passed,len(out),report['teacherQualified'])
if __name__=='__main__':main()
