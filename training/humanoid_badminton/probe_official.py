"""Gate the physically modified exact official locomotion actor.

Independent commands with real wrist racket attached; every episode starts
once, walks under 6s command, stops under 2s command, and measures actual
displacement/foot support/recovery. This qualifies only baseline unloaded
footwork, not racket-ready balance or a return.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv, DEFAULT_ASSETS, ACTOR_SHA, MODEL_SHA
from .env import digest

def evaluate(assets,seed=729831,random_trials=8):
    rng=np.random.default_rng(seed)
    fixed=[[0,0,0],[0,.25,0],[.3,0,0]]
    randomized=[]
    for _ in range(random_trials):
        theta=float(rng.uniform(-np.pi,np.pi));speed=float(rng.uniform(.16,.36))
        randomized.append([speed*np.cos(theta),speed*np.sin(theta),0.])
    e=OfficialResidualEnv(assets,stage='footwork')
    out=[]
    for i,cmd in enumerate(fixed+randomized):
        o,_=e.reset(command=cmd);travel=None
        for k in range(400):
            if k==300:
                travel=np.array(e.data.qpos[:2]-e.start_root[:2])
                e.override=np.zeros(3,np.float32)
            o,reward,terminated,truncated,info=e.step(np.zeros(29))
            if terminated or truncated:break
        target=np.asarray(cmd[:2]);speed=float(np.linalg.norm(target));projection=0. if travel is None or speed<.1 else float(travel@target/speed)
        move_ok= speed<.1 or (projection>=6*speed*.40 and min(info['supported_swings'])>=4)
        qualified=bool(info['valid'] and not info['fell'] and not info['outside'] and info['time']>=7.99 and info['recovered'] and info['min_height']>.70 and info['max_tilt']<.16 and move_ok)
        res={'split':'fixed' if i<len(fixed) else 'independent','command':list(cmd),'projectionBeforeStopM':projection,'qualifiedFootwork':qualified,'result':info}
        out.append(res);print(i,cmd,qualified,projection,info['supported_swings'],info['recovered'],flush=True)
    counts={key:{'trials':len(items),'qualified':sum(x['qualifiedFootwork'] for x in items)} for key in ('fixed','independent') for items in [[r for r in out if r['split']==key]]}
    return {'schemaVersion':1,'officialActorSha256':ACTOR_SHA,'officialModelSha256':MODEL_SHA,'sportsSourceSha256':digest(),'modifiedSportsModelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),
            'independentSeed':seed,'physicsDt':.005,'policyDt':.02,'scope':'Zero residual externally pretrained actor with rigid 88g racket; unloaded locomotion only, not racket-ready or sport skill',
            'counts':counts,'cases':out}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=729831);p.add_argument('--random-trials',type=int,default=8);a=p.parse_args()
    if not 4<=a.random_trials<=100:raise ValueError('Bounded independent test size required')
    r=evaluate(a.assets,a.seed,a.random_trials);Path(a.output).write_text(json.dumps(r,indent=2)+'\n');print(r['counts'])
