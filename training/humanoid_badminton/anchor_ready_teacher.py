"""Measured bounded correction teacher over an independently functional anchor.

This is deterministic analytic control, not new learned sport. Unlike direct
arm override, it preserves the exact qualified .20 learned action mask and
adds bounded per-joint position error correction only after physical
movement/settling, with a measured stability guard. Candidate selection uses
training goals only; fresh independent actual functional gate follows.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv,DEFAULT_ASSETS
from .env import cubic

class Anchor:
    def __init__(self,report,teacher,functional,checkpoint):
        self.report=json.loads(Path(report).read_text());t=json.loads(Path(teacher).read_text());f=json.loads(Path(functional).read_text());path=Path(checkpoint)
        self.fraction=self.report['readyFraction'];self.balance=t['selectedCounterbalance']
        self.sha=hashlib.sha256(path.read_bytes()).hexdigest()
        if self.sha!=self.report['checkpointSha256'] or self.sha!=f['checkpointSha256'] or hashlib.sha256(Path(teacher).read_bytes()).hexdigest()!=self.report['teacherReportSha256']:
            raise ValueError('Exact qualified prior and mask required')
        if not self.report['qualifiedNative'] or f['functionalQualified']/len(f['trials'])<.875:
            raise ValueError('Independently functional prior required')
        self.w=dict(np.load(path,allow_pickle=False))
    def __call__(self,e,o):
        z=np.asarray(o,dtype=np.float32).copy();z[128]=self.fraction;z=np.clip(z,-10,10)
        for k in ('body.0','body.2'):z=np.tanh(self.w[k+'.weight']@z+self.w[k+'.bias'])
        pred=np.tanh(self.w['actor.weight']@z+self.w['actor.bias'])
        a=np.zeros(29);a[e.right]=pred[e.right]
        if self.balance>0:a[e.left]=pred[e.left]
        return a

def control(e,o,anchor,parameters):
    if e.data.time<5.5:return np.zeros(29)
    base=anchor(e,o)
    cmd=e._target_command();phase=(e.phase+.02/.6)%1
    src=e.actor.default+e.actor.scale*e.actor(e._base_obs(cmd,phase))
    ctrl=src+e.strength*base
    gain,blend,bound,ramp=parameters
    # Only the incremental physical right-arm target correction; all other
    # learned anchor and original source controls are preserved.
    q=e.data.qpos[e.qadr[e.right]]
    desired=e.right_goal+gain*(e.right_goal-q)
    delta=np.clip(blend*(desired-ctrl[e.right])/e.strength[e.right],-bound,bound)
    tilt=2*np.arcsin(min(1.,np.hypot(e.data.qpos[4],e.data.qpos[5])))
    velocity=float(np.linalg.norm(e.data.qvel[:2]))
    stability=min(1.,max(0.,(.24-tilt)/.12),max(0.,(.38-velocity)/.25))
    base[e.right]+=delta*cubic((e.data.time-5.5)/ramp)*stability
    return np.clip(base,-1,1)

def qualify(info,frac):
    return bool(info['valid'] and not info['fell'] and not info['outside'] and info['recovered'] and info['time']>=7.99 and info['arm_mean_absolute_error_rad']<=max(.06,min(.15,.6*frac)) and info['target_distance_m']<=.30 and abs(info['heading_rad'])<=.35 and info['arm_max_absolute_error_rad']<=.35 and info['racket_pose_error_m'] is not None and info['racket_pose_error_m']<=.24 and info['racket_z']>=info['racket_goal_z']-.15)

def run(e,seed,anchor,parameters):
    o,_=e.reset(seed=seed)
    for _ in range(400):
        a=control(e,o,anchor,parameters)
        o,r,term,trunc,info=e.step(a)
        if term or trunc:break
    return {'seed':seed,'qualified':qualify(info,e.ready_fraction),'result':info,'parameters':list(parameters)}

def main():
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--prior-report',required=True);p.add_argument('--prior-teacher',required=True);p.add_argument('--prior-functional',required=True);p.add_argument('--prior-checkpoint',required=True);p.add_argument('--output',required=True)
    p.add_argument('--train-seed',type=int,default=716131);p.add_argument('--eval-seed',type=int,default=519713);p.add_argument('--fraction',type=float,default=.30)
    a=p.parse_args()
    anchor=Anchor(a.prior_report,a.prior_teacher,a.prior_functional,a.prior_checkpoint)
    if not 0<a.fraction-anchor.fraction<=.1000001 or a.train_seed==a.eval_seed:raise ValueError('Bounded adjacent stage and independent seeds required')
    e=OfficialResidualEnv(a.assets,stage='ready',ready_fraction=a.fraction)
    if hashlib.sha256(e.xml.encode()).hexdigest()!=anchor.report['modifiedSportsModelSha256']:raise ValueError('Physical model changed')
    rng=np.random.default_rng(a.train_seed);seeds=rng.integers(2**31,size=4).tolist()
    candidates=[(.4,.6,.10,1.0),(.4,.8,.14,1.0),(.7,.8,.14,1.3),(.5,1.,.18,1.3),(.5,.6,.14,.7),(.8,.8,.18,.8),(.3,.9,.10,1.3),(.6,1.,.22,1.5)]
    train=[];rank=[]
    for parameters in candidates:
        rows=[run(e,s,anchor,parameters) for s in seeds];train.extend(rows)
        passed=sum(r['qualified'] for r in rows);pose=float(np.mean([r['result']['racket_pose_error_m'] for r in rows]))
        recover=sum(r['result']['recovered'] for r in rows);rank.append((passed,recover,-pose,parameters))
        print('TRAIN',parameters,passed,recover,pose,flush=True)
    rank.sort(reverse=True);chosen=rank[0][-1]
    rng=np.random.default_rng(a.eval_seed);out=[]
    for s in rng.integers(2**31,size=12).tolist():
        r=run(e,s,anchor,chosen);out.append(r);print('EVAL',r['qualified'],r['result']['recovered'],r['result']['racket_pose_error_m'],r['result']['arm_max_absolute_error_rad'],flush=True)
    passed=sum(r['qualified'] for r in out)
    report={'schemaVersion':1,'method':'Analytic measured bounded correction over exact previously functional learned anchor','priorCheckpointSha256':anchor.sha,'modifiedSportsModelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),
            'readyFraction':a.fraction,'trainSeed':a.train_seed,'evalSeed':a.eval_seed,'training':train,'selectedParameters':list(chosen),'independent':out,'qualifiedTrials':passed,'functionalTeacherQualified':passed>=11,
            'scope':'Actual post-settle arm posture/3D racket reach, not a strike, rally or learned whole-body gait.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('FINAL',passed,len(out),report['functionalTeacherQualified'])
if __name__=='__main__':main()
