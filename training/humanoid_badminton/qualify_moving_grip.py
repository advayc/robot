"""Fresh independent physical articulated free-racket grip while walking.

Actual handle seating, then physical release of arm preparation, original
externally pretrained locomotion actor drives real legs, and actual fingers
retain independently force-limited closure. No rigid attachment or weld.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .grip_probe import Grip,sha
from .official_residual_env import DEFAULT_ASSETS

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=319729);a=p.parse_args()
    e=Grip(a.articulated_model,a.articulated_report,a.assets);snap=e.prepare(.25,thumb1=0.)
    center=np.array([.115,.028,-.006]);rng=np.random.default_rng(a.seed);rows=[]
    commands=[[.12,0,0],[.18,0,0],[0,.12,0],[0,-.12,0]]
    for label,n,ranges,angle in [('narrow',12,[.0012,.0006,.002],1.2),('broad',8,[.004,.002,.006],4.)]:
        for i in range(n):
            c=center+rng.uniform(-1,1,3)*np.asarray(ranges);ang=float(rng.uniform(-angle,angle));cmd=commands[i%len(commands)]
            r=e.trial(snap,c,1,1.1,thumb1=-.8,close=.10,angle_deg=ang,seconds=7.,min_hold=4.5,command=cmd,seated_gate=True,arm_release=True)
            velocity=np.asarray(cmd[:2]);speed=float(np.linalg.norm(velocity));motion=r.get('movementDisplacementM');projection=0. if motion is None else float(np.asarray(motion[:2])@velocity/speed)
            supports=r.get('movementSupportedSwings',[0,0])
            qualified=bool(r['qualified'] and projection>=3*speed*.4 and min(supports)>=2 and r['movementSupportTicks']>=450)
            rows.append({'split':label,'command':cmd,'projectionM':projection,'qualifiedMovingGrip':qualified,'result':r})
            print(label,i,cmd,qualified,r.get('qualified'),projection,supports,r.get('longestSeatedHoldSeconds'),r.get('steadyRelativeDriftM'),flush=True)
    summary={}
    for b in ('narrow','broad'):
        rs=[r for r in rows if r['split']==b]
        summary[b]={'trials':len(rs),'qualifiedMovingGrip':sum(x['qualifiedMovingGrip'] for x in rs),'qualifiedStationaryGateDuringMotion':sum(x['result']['qualified'] for x in rs),'initialDeepOverlapRejected':sum(bool(x['result']['initial']['deepOverlap']) for x in rs)}
    report={'sourceArticulatedModelSha256':sha(a.articulated_model),'sourceReportSha256':sha(a.articulated_report),'freeRacketModelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),
            'seed':a.seed,'summary':summary,'trials':rows,'scope':'Actual source articulated hand holds physically free 88g racket during externally pretrained 29-joint locomotion; finger controller scripted, no autonomous pickup/strike/rally. Actual cold reset placement, all failed perturbations retained.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('FINAL',summary)
if __name__=='__main__':main()
