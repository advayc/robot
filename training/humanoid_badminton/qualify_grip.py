"""Independent physical free-racket handle qualification, fixed negatives."""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .grip_probe import Grip,sha
from .official_residual_env import DEFAULT_ASSETS

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=691287);p.add_argument('--seated-gate',action='store_true');a=p.parse_args()
    e=Grip(a.articulated_model,a.articulated_report,a.assets);snap=e.prepare(.25,thumb1=0.)
    rng=np.random.default_rng(a.seed);center=np.array([.115,.028,-.006]);rows=[]
    cases=[('calibrated',center,0.)]
    for label,n,ranges,angle in [('narrow',12,[.0012,.0006,.002],1.2),('broad',8,[.004,.002,.006],4.)]:
        for i in range(n):cases.append((label,center+rng.uniform(-1,1,3)*np.asarray(ranges),float(rng.uniform(-angle,angle))))
    for label,c,ang in cases:
        active=e.trial(snap,c,1,1.1,thumb1=-.8,close=.10,angle_deg=ang,seconds=5.,min_hold=3.5,seated_gate=a.seated_gate)
        fixed=e.trial(snap,c,1,.25,thumb1=0.,close=.10,angle_deg=ang,seconds=5.,min_hold=3.5,seated_gate=a.seated_gate)
        rows.append({'split':label,'active':active,'fixed':fixed})
        print(label,c.tolist(),ang,active.get('qualified'),active.get('physicalHold'),active.get('longestHoldSeconds'),active.get('steadyRelativeDriftM'),fixed.get('physicalHold'),flush=True)
    summaries={}
    for label in ('calibrated','narrow','broad'):
        rs=[x for x in rows if x['split']==label]
        summaries[label]={'contexts':len(rs),'activeQualified':sum(x['active']['qualified'] for x in rs),'activePhysicalHold':sum(x['active'].get('physicalHold',False) for x in rs),'fixedPhysicalHold':sum(x['fixed'].get('physicalHold',False) for x in rs)}
    # Exploratory movement only after qualified static grip; no claim
    # from this candidate unless actual hold, displacement and recovery pass.
    moved=e.trial(snap,center,1,1.1,thumb1=-.8,close=.1,seconds=6.,min_hold=4.,command=[.15,0,0],seated_gate=a.seated_gate)
    report={'sourceArticulatedModelSha256':sha(a.articulated_model),'sourceReportSha256':sha(a.articulated_report),'freeRacketModelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),
            'seed':a.seed,'seatedGate':a.seated_gate,'summary':summaries,'trials':rows,'exploratoryMoveGrip':moved,'scope':'Actual articulated source fingers and physical 88g free racket, no weld or external grip force, no strike or game claim. Soft initial contact <=1.5mm; all failures retained.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('FINAL',summaries,'move',moved.get('qualified'),moved.get('rootDisplacementM'),flush=True)
if __name__=='__main__':main()
