"""Independent CPU learned exemplar baselines for the physical teacher.

No torch dependency and no GPU claim. Once the independent teacher gate passes,
compare fixed prior, learned context retrieval and retrieval+local kinematic
feedback on identical never-trained physical contexts. No per-case rollout
search at evaluation time. Keep every miss.
"""
from __future__ import annotations
import argparse,json
from pathlib import Path
from dataclasses import asdict
import numpy as np
from .teacher import PhysicalReturnTeacher,clipped,features,intercept,make_context
from .train_student import audit_teacher,make_dataset,bands_through
from .calibrate import control
from .env import digest

class ContextualStudent:
    def __init__(self,teacher,rows,correct=False):
        self.T=teacher;self.rows=rows;self.x,self.y=make_dataset(rows)
        self.sigma=np.maximum(self.x.std(axis=0),.06)
        self.correct=correct
    def __call__(self,position,velocity,elapsed=0.):
        f=features(position,velocity,elapsed)
        nearest=int(np.argmin(np.sum(((self.x-f)/self.sigma)**2,axis=1)))
        a=self.y[nearest].astype(float).copy()
        c=self.rows[nearest]['context'];oldt,oldp,oldv=intercept(c['position'],c['velocity'])
        t,p,v=intercept(position,velocity)
        a[7]+=t+elapsed-oldt
        if self.correct:
            # Preserve the physically successful reference strike's face
            # orientation; adjust for measured lateral/vertical differences
            # using the local kinematic sensitivity (no simulator state write).
            alpha=.72
            joint=self.T.pre+(a[:7]-self.T.pre)*alpha
            pos,n=self.T._pose(joint)
            delta=np.r_[(p-oldp)*2.5,np.zeros(3)]
            jac=np.empty((6,7))
            for j in range(7):
                q=joint.copy();q[j]+=.001
                pp,nn=self.T._pose(q);jac[:,j]=np.r_[(pp-pos)*2500,(nn-n)*1000]
            corr=jac.T@np.linalg.solve(jac@jac.T+.12*np.eye(6),delta)
            a[:7]+=np.clip(corr/alpha,-.13,.13)
        return clipped(a)

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--teacher-report',required=True);ap.add_argument('--output',required=True)
    ap.add_argument('--stage',choices=('narrow','medium','broad'),default='narrow');ap.add_argument('--per-band',type=int,default=24);ap.add_argument('--seed',type=int,default=8203191)
    args=ap.parse_args();raw=json.loads(Path(args.teacher_report).read_text())
    rows,gates=audit_teacher(raw,args.stage)
    if args.seed in (raw['settings']['train_seed'],raw['settings']['gate_seed']) or not 12<=args.per_band<=100:
        raise ValueError('Bounded new independent evaluation required')
    T=PhysicalReturnTeacher();retrieval=ContextualStudent(T,rows);adaptive=ContextualStudent(T,rows,True)
    rng=np.random.default_rng(args.seed);results=[]
    for b in bands_through(args.stage):
        for i in range(args.per_band):
            c=make_context(rng,i,'cpu-student-holdout',b)
            actions={}
            for label,actor in [('prior',None),('learned_retrieval',retrieval),('learned_retrieval_feedback',adaptive)]:
                if actor is None:
                    a=np.r_[control(c['speedMps']),np.clip(.45-.06*(c['speedMps']-9),.36,.60),.3]
                else:a=actor(c['position'],c['velocity'])
                r=T.env.run(T.ready,c['position'],c['velocity'],a[:7],start=a[7],duration=a[8],
                            recover_start=max(1.,a[7]+a[8]+.1),feedback=actor)
                actions[label]={'initialAction':a.tolist(),'result':asdict(r)}
            results.append({'context':c,'policies':actions})
            print(c['name'],[(k,v['result']['score'],v['result']['recovered']) for k,v in actions.items()],flush=True)
    summary={}
    for label in ('prior','learned_retrieval','learned_retrieval_feedback'):
        summary[label]={}
        for b in bands_through(args.stage):
            rs=[x['policies'][label]['result'] for x in results if x['context']['name'].split('-')[-2]==b]
            summary[label][b]={'trials':len(rs),'qualified':sum(r['score'] and r['recovered'] for r in rs),'active':sum(r['active'] for r in rs),'recovered':sum(r['recovered'] for r in rs)}
    report={'modelSha256':digest(),'backend':'MuJoCo CPU','student':'Nearest successful physical teacher exemplar and optional local kinematic feedback',
            'teacherGate':gates,'evaluationSeed':args.seed,'trainedContexts':len(rows),'summary':summary,'results':results,
            'scope':'Standing pre-strike feedback; no learned full-body footwork/rally or browser parity, no per-eval teacher search.'}
    Path(args.output).write_text(json.dumps(report,indent=2)+'\n')
    print(summary,flush=True)

if __name__=='__main__':main()
