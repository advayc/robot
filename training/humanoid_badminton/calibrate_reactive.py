"""Tune analytic feedback on training contexts; evaluate untouched contexts.

Every attempt is an actual MuJoCo simulation with 50Hz measured shuttle/racket
state feedback and original force-limited actuators. This is analytic
control, not learned, not a game or gait policy. Selection occurs only on the
training split, independent holdouts are evaluated exactly once.
"""
from __future__ import annotations
import argparse
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
import json
from pathlib import Path
import numpy as np
from .env import HumanoidBadminton,digest
from .teacher import make_context
from .reactive import run

E=None;S=None

def task(row):
    global E,S
    if E is None:E=HumanoidBadminton();S=E.make_ready()
    case,parameters=row
    r=run(E,S,case,**parameters)
    return {'context':case,'parameters':parameters,'result':asdict(r)}

def summarize(rows):
    return {b:{'trials':len(rs),'legalAndRecovered':sum(x['result']['score'] and x['result']['recovered'] for x in rs),'active':sum(x['result']['active'] for x in rs),'recovered':sum(x['result']['recovered'] for x in rs)}
            for b in ('narrow','medium','broad') for rs in [[r for r in rows if r['context']['name'].split('-')[-2]==b]]}

def main():
    p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--train-seed',type=int,default=513220);p.add_argument('--eval-seed',type=int,default=802331);p.add_argument('--workers',type=int,default=2)
    a=p.parse_args()
    if a.train_seed==a.eval_seed or not 1<=a.workers<=4:raise ValueError('Independent bounded evaluation required')
    train_rng=np.random.default_rng(a.train_seed);eval_rng=np.random.default_rng(a.eval_seed)
    train=[make_context(train_rng,i,'analytic-train',b) for b in ('narrow','medium') for i in range(6)]
    holdout=[make_context(eval_rng,i,'analytic-holdout',b) for b,n in (('narrow',24),('medium',12),('broad',12)) for i in range(n)]
    # Deterministic candidate family selected from nominal calibration only.
    # Active flight position/pose are observed online; fixed parameters are
    # shared across all actual unseen flight contexts.
    candidates=[{'swing_speed':speed,'lead':lead,'face_lift':lift}
                for speed,lead,lift in [(1.4,.065,2.2),(1.4,.065,3.2),(2.1,.035,2.2),(2.1,.065,3.2),(1.75,.05,2.7),(1.8,.07,3.4)]]
    all_train=[];rank=[]
    with ProcessPoolExecutor(max_workers=a.workers) as pool:
        for c in candidates:
            rows=list(pool.map(task,[(x,c) for x in train]))
            all_train.extend(rows);s=summarize(rows)
            score=sum(r['result']['score'] and r['result']['recovered'] for r in rows)
            quality=sum(np.clip(r['result']['clearance'] or -1.,-1.,.3) for r in rows)
            rank.append((score,quality,c,s))
            print('TRAIN',c,s,flush=True)
        rank.sort(key=lambda x:(x[0],x[1]),reverse=True);chosen=rank[0][2]
        print('CHOSEN ON TRAIN ONLY',chosen,flush=True)
        results=[]
        for r in pool.map(task,[(x,chosen) for x in holdout]):
            results.append(r)
            print(r['context']['name'],r['result']['score'],r['result']['active'],r['result']['recovered'],flush=True)
    report={'schemaVersion':1,'modelSha256':digest(),'method':'Analytic 50Hz closed-loop physical racket pose and measured flight prediction; not learned.',
            'trainSeed':a.train_seed,'holdoutSeed':a.eval_seed,'trainTrials':all_train,'selectedParameters':chosen,
            'trainingRank':[{'score':x[0],'margin':x[1],'parameters':x[2],'summary':x[3]} for x in rank],
            'holdoutSummary':summarize(results),'holdoutTrials':results}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('FINAL',report['holdoutSummary'],flush=True)
if __name__=='__main__':main()
