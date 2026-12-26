"""Seeded native contact qualification after a measured moving paddle grip.

The candidate is frozen from physical development trials; the evaluator does
not optimize on its independent trial outcomes. Active and passive controls
share each actual measured cold state and inbound feed.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .physics import PaddleGrip
from .return_env import TableReturn
from .qualify_grip import face_court,moving

def contact_good(r):
    return bool(r['activePaddleContact'] and r['ownBounceQualified'] and r['retainedGrip'] and r['recovered'] and not r['illegalBallContact'] and not r['netHit'] and not r['equipmentTouch'] and r['hitEpisodes']==1 and r['incomingClearanceM'] is not None and r['incomingClearanceM']>0)

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--historical-regulation-only-pilot',action='store_true');p.add_argument('--paddle-material');p.add_argument('--calibration',required=True);p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=193577);a=p.parse_args()
    calibration_path=Path(a.calibration);bank=json.loads(calibration_path.read_text());qualified=[r for r in bank if contact_good(r)]
    if not qualified:raise RuntimeError('No actual calibrated active paddle contact')
    chosen=max(qualified,key=lambda r:(r['legalReturn'],r['maxOutboundYMps']));c=chosen['candidate'];center=np.asarray(c['center']);twist=c['twist'];params=chosen['params'];base=chosen['feed']
    g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);snap=face_court(g.prepare(.25,thumb1=0.));e=TableReturn(g,a.material,a.paddle_material,allow_regulation_only_pilot=a.historical_regulation_only_pilot)
    ref=moving(g,snap,center,twist)
    if not ref['qualified']:raise RuntimeError('Frozen calibration moving grip did not reproduce')
    head0=g.data.site('racket_center').xpos.copy();rng=np.random.default_rng(a.seed);rows=[]
    for i in range(12):
        c2=center+rng.uniform(-1,1,3)*np.array([.0002,.00015,.0003]);t2=twist+float(rng.uniform(-.7,.7));angle=float(rng.uniform(-.3,.3));move=moving(g,snap,c2,t2,angle)
        if not move['qualified']:
            rows.append({'index':i,'movingGrip':move,'active':None,'passive':None});print(i,'initial/grip reject',flush=True);continue
        head=g.data.site('racket_center').xpos.copy();pos=np.array(base['position']);pos[0]+=head[0]-head0[0]+rng.uniform(-.008,.008);pos[2]+=head[2]-head0[2]+rng.uniform(-.008,.008);vel=np.asarray(base['velocity'])+rng.uniform(-1,1,3)*np.array([.025,.035,.025]);feed={'position':pos.tolist(),'velocity':vel.tolist()}
        active=e.trial(g.last_measured_state,feed,params,orientation_target=c.get('target'));passive=e.trial(g.last_measured_state,feed,[0,0,0,0,0,.12,.32]);rows.append({'index':i,'movingGrip':move,'active':active,'passive':passive});print(i,contact_good(active),active['legalReturn'],contact_good(passive),passive['hit'],flush=True)
    summary={'trials':len(rows),'qualifiedMovingGrip':sum(r['movingGrip']['qualified'] for r in rows)}
    for label in ('active','passive'):
        rr=[r[label] for r in rows if r[label] is not None];summary[label]={'strictContact':sum(contact_good(r) for r in rr),'actualPaddleContact':sum(r['hit'] for r in rr),'ownBounce':sum(r['ownBounceQualified'] for r in rr),'retainedGrip':sum(r['retainedGrip'] for r in rr),'recovered':sum(r['recovered'] for r in rr),'legalReturn':sum(r['legalReturn'] for r in rr)}
    report={'schemaVersion':1,'modelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),'materialReportSha256':e.material_sha,'sourceCalibrationSha256':hashlib.sha256(calibration_path.read_bytes()).hexdigest(),'seed':a.seed,'selected':chosen,'summary':summary,'independent':rows,'scope':'Native staged cold episode from actual physically moving paddle grip, actual incoming bounce/contact. No autonomous pickup, service, rally or browser equivalence.'};Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print(summary,flush=True)
if __name__=='__main__':main()
