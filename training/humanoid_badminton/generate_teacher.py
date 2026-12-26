"""Reproducible bounded physical teacher generation and independent gate.

Usage: python -m training.humanoid_badminton.generate_teacher --output ... --train 20 --gate 8
Every attempted trial is retained, including misses. A later student trainer
will refuse to train if the independent physical teacher gate is inadequate.
"""
from __future__ import annotations
import argparse
from concurrent.futures import ProcessPoolExecutor
import json
from pathlib import Path
import numpy as np
from .teacher import PhysicalReturnTeacher, make_context, features
from .env import digest

_WORKER=None

def task(row):
    global _WORKER
    if _WORKER is None:_WORKER=PhysicalReturnTeacher()
    c,seed,budget=row
    out=_WORKER.search(c['position'],c['velocity'],seed=seed,budget=budget)
    return {'context':c,'teacherQuerySeed':seed,**out}

def summary(rows):
    return {band:{'contexts':len(xs),'legalAndRecovered':sum(bool(x['best']['result']['score'] and x['best']['result']['recovered']) for x in xs),'physicalRollouts':sum(len(x['attempts']) for x in xs)}
            for band in ('narrow','medium','broad')
            for xs in [[x for x in rows if x['context']['name'].split('-')[-2]==band]]}

def make_rows(train,gate,seed_train,seed_gate,budget,bands):
    # Distinct deterministic seeds and no data-dependent resampling.
    if seed_train==seed_gate:raise ValueError('Train and independent gate seeds must be different')
    rows=[]
    for count,seed,split in [(train,seed_train,'train'),(gate,seed_gate,'teacher-gate')]:
        rng=np.random.default_rng(seed)
        for i in range(count):
            band=bands[i%len(bands)]
            c=make_context(rng,i,split,band)
            rows.append((c,int(rng.integers(2**31)),budget))
    return rows

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',required=True);p.add_argument('--stage',choices=('narrow','medium','broad'),default='narrow');p.add_argument('--train',type=int,default=30)
    p.add_argument('--gate',type=int,default=18);p.add_argument('--budget',type=int,default=36)
    p.add_argument('--workers',type=int,default=2);p.add_argument('--train-seed',type=int,default=6723)
    p.add_argument('--gate-seed',type=int,default=91187)
    args=p.parse_args()
    if not 1<=args.workers<=8 or not 1<=args.budget<=120 or not 3<=args.train<=1000 or not 3<=args.gate<=300:
        raise ValueError('Explicit bounded rollout budget required')
    bands=('narrow','medium','broad')[:('narrow','medium','broad').index(args.stage)+1]
    rows=make_rows(args.train,args.gate,args.train_seed,args.gate_seed,args.budget,bands)
    report={'schemaVersion':1,'modelSha256':digest(),'backend':'MuJoCo CPU','settings':vars(args),'completed':False,'train':[],'teacherGate':[]}
    path=Path(args.output);path.parent.mkdir(parents=True,exist_ok=True)
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for r in pool.map(task,rows):
            key='train' if r['context']['name'].startswith('train-') else 'teacherGate'
            report[key].append(r)
            report['summary']={k:summary(report[k]) for k in ('train','teacherGate')}
            print(r['context']['name'],r['best']['result']['score'],r['best']['result']['recovered'],len(r['attempts']),flush=True)
            path.write_text(json.dumps(report,indent=2)+'\n')
    report['completed']=True;path.write_text(json.dumps(report,indent=2)+'\n')
    print(report['summary'],flush=True)
if __name__=='__main__':main()
