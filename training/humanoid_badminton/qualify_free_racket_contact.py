"""Strict independently calibrated own-side active free-racket contact research.

Calibrate a limited actual candidate family; then new genuinely moving grip
and incoming serve contexts are physically replayed with an active stroke
and a matched passive motor control. A contact result is not a legal
return. Only actual two net crossings and legal landing qualify return.
"""
from __future__ import annotations
import argparse,json,hashlib,itertools
from pathlib import Path
import numpy as np
from .grip_probe import Grip
from .free_racket_strike import FreeStrike
from .official_residual_env import DEFAULT_ASSETS

def contact_good(v):
    return bool(v['activePhysicalRacketContact'] and v['retainedGrip'] and v['recovered'] and v['incomingClearanceM'] is not None and v['incomingClearanceM']>0
                and v['contactPosition'] is not None and v['contactPosition'][1]<.985 and not v['robotNetContact'] and not v['racketNetContact'] and not v['otherShuttleContactBeforeStrike'] and not v['incomingNetHit'])
def cork_face(v):return bool(contact_good(v) and set(v['firstContactPair'])=={'shuttle_cork','racket_face'})
def prepare(g,snapshot,twist,center=(.115,.028,-.006),angle=0.):
    return g.trial(snapshot,center,1,1.1,thumb1=-.8,close=.1,seconds=7.,min_hold=4.5,command=[.18,0,0],seated_gate=True,arm_release=True,face_twist_deg=twist,angle_deg=angle)
def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--material-report',required=True);p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=417129);a=p.parse_args()
    g=Grip(a.articulated_model,a.articulated_report,a.assets);snapshot=g.prepare(.25,thumb1=0.);training=[];calibrated_heads={}
    for twist,yaw in [(0,.65),(60,0.)]:
        move=prepare(g,snapshot,twist)
        if not move['qualified']:raise RuntimeError('Actual calibration moving grip failed')
        e=FreeStrike(g,a.material_report);calibrated_heads[twist]=g.data.site('racket_center').xpos.copy()
        for roll,z,x in itertools.product([-.35,-.55],[2.12,2.18,2.22],[.88,.90]):
            v=e.trial(g.last_measured_state,{'position':[x,2.8,z],'velocity':[0,-7.,-.1]},[yaw,roll,0,0,0,.35,.25])
            v['twist']=twist;v['qualifiedContact']=contact_good(v);v['qualifiedCorkFace']=cork_face(v);training.append(v)
            print('CAL',twist,roll,z,x,v['qualifiedCorkFace'],v['legalReturn'],v['maxOutboundYMps'],flush=True)
    # Legal score dominates; otherwise choose real cork/stringbed positive
    # outbound contact. No independent outcomes enter parameter selection.
    training.sort(key=lambda r:(r['legalReturn'],r['qualifiedCorkFace'],r['qualifiedContact'],r['maxOutboundYMps']),reverse=True)
    chosen=training[0]
    if not chosen['qualifiedCorkFace']:raise RuntimeError('No calibrated real cork face strike')
    twist=chosen['twist'];params=chosen['params'];base=chosen['serve'];head0=calibrated_heads[twist]
    rng=np.random.default_rng(a.seed);rows=[]
    for i in range(12):
        center=np.array([.115,.028,-.006])+rng.uniform(-1,1,3)*np.array([.0012,.0006,.002])
        angle=float(rng.uniform(-1.2,1.2));move=prepare(g,snapshot,twist,center,angle)
        if not move['qualified']:
            rows.append({'index':i,'movingGrip':move,'active':None,'passive':None});print('EVAL',i,'initial grip failed',flush=True);continue
        state=g.last_measured_state;head=g.data.site('racket_center').xpos.copy()
        serve={'position':[float(base['position'][0]+head[0]-head0[0]+rng.uniform(-.012,.012)),base['position'][1],float(base['position'][2]+head[2]-head0[2]+rng.uniform(-.028,.028))],
               'velocity':[0.,float(base['velocity'][1]+rng.uniform(-.10,.10)),base['velocity'][2]]}
        active=e.trial(state,serve,params);passive=e.trial(state,serve,[0,0,0,0,0,.35,.25])
        for v in (active,passive):v['qualifiedContact']=contact_good(v);v['qualifiedCorkFace']=cork_face(v)
        rows.append({'index':i,'movingGrip':move,'active':active,'passive':passive})
        print('EVAL',i,active['qualifiedCorkFace'],active['legalReturn'],passive['qualifiedCorkFace'],passive['legalReturn'],flush=True)
    summary={'trials':len(rows),'physicalMoveGrip':sum(r['movingGrip']['qualified'] for r in rows)}
    for label in ('active','passive'):
        rs=[r[label] for r in rows if r[label] is not None];summary[label]={'qualifiedContact':sum(x['qualifiedContact'] for x in rs),'corkFaceContact':sum(x['qualifiedCorkFace'] for x in rs),'legalReturn':sum(x['legalReturn'] for x in rs),'retainedGrip':sum(x['retainedGrip'] for x in rs),'recovered':sum(x['recovered'] for x in rs)}
    report={'schemaVersion':1,'modelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),'materialReportSha256':e.material_sha,'seed':a.seed,'calibration':training,
            'selected':chosen,'independent':rows,'summary':summary,'scope':'Strict physical own-side free-held racket strike after measured moving-grip cold reset; contact is not legal return, no continuous rally or browser claim.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('FINAL',summary,flush=True)
if __name__=='__main__':main()
