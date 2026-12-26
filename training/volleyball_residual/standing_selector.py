"""Bounded CPU calibration of an observed-ball-context arm profile selector.

The classifier selects one deterministic physical arm trajectory using the
initial measured ball state. No learned ball-aware PPO actor is implied.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import numpy as np
import mujoco as mj
from .standing_volley import scaled_model,prepare,trial,NOMINAL,ACTIVE,FIXED
from .model import ROOT,POLICY_DIR
from .teacher import Teacher

SCALE=np.array([.01,.012,.009,.035,.025,.025])
PROFILES=(FIXED,ACTIVE,(.2,-.4,0.,.08,.25),(.4,-.6,0.,.13,.25),(.4,-.6,0.,.03,.25),(-.2,.1,0.,.08,.25),(.2,-.3,.1,.08,.25))

def contexts(seed,n):
    rng=np.random.default_rng(seed)
    return [tuple(np.asarray(NOMINAL)+x*SCALE) for x in rng.uniform(-1,1,(n,6))]

def features(context):
    # Predict projectile relative position when it reaches the initial hand
    # center x. Actual controller/physics still determines all contacts.
    dx,dy,dz,vx,vy,vz=context;time=-dx/vx
    return np.array([dy+vy*time,dz+vz*time-4.905*time*time,time,vx,vy,vz-9.81*time])

def select(calibration,context):
    v=np.asarray([features(r['context']) for r in calibration]);query=features(context)
    distance=np.linalg.norm((v-query)/[.018,.025,.01,.035,.025,.08],axis=1)
    ids=np.argsort(distance)[:7];weights=1/(.25+distance[ids])**2
    scores=np.average(np.asarray([calibration[i]['success'] for i in ids]),weights=weights,axis=0)
    return int(np.argmax(scores)),scores.tolist()

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--policy-dir',type=Path,default=POLICY_DIR);p.add_argument('--out',type=Path,default=ROOT/'reports/volleyball/standing/selector.json');p.add_argument('--calibration',type=int,default=24);p.add_argument('--heldout',type=int,default=24);a=p.parse_args()
    if not 4<=a.calibration<=64 or not 4<=a.heldout<=64:raise ValueError('Bounded 4–64 contexts per bank')
    m=mj.MjModel.from_xml_string(scaled_model(a.policy_dir));t=Teacher(a.policy_dir);prep,_=prepare(m,t)
    calibration=[]
    for i,ctx in enumerate(contexts(21903,a.calibration)):
        rows=[trial(m,t,prep,ctx,profile) for profile in PROFILES]
        calibration.append(dict(context=list(ctx),success=[r['cleanPass'] for r in rows],trials=rows))
        print('CAL',i,calibration[-1]['success'],flush=True)
    held=[]
    for i,ctx in enumerate(contexts(59231,a.heldout)):
        chosen,scores=select(calibration,ctx);fixed=trial(m,t,prep,ctx,FIXED);selected=fixed if chosen==0 else trial(m,t,prep,ctx,PROFILES[chosen]);nominal=selected if chosen==1 else trial(m,t,prep,ctx,ACTIVE)
        held.append(dict(context=list(ctx),chosen=chosen,scores=scores,fixed=fixed,selected=selected,nominal=nominal))
        print('HELD',i,chosen,selected['cleanPass'],fixed['cleanPass'],nominal['cleanPass'],flush=True)
    report=dict(schemaVersion=1,kind='scaled-standing-volley-context-selector',scope='CPU calibrated selection of deterministic arm profiles, not PPO or regulation spike',calibrationSeed=21903,heldoutSeed=59231,profiles=PROFILES,calibration=calibration,heldout=held,selectedPasses=sum(r['selected']['cleanPass'] for r in held),fixedPasses=sum(r['fixed']['cleanPass'] for r in held),nominalPasses=sum(r['nominal']['cleanPass'] for r in held),heldoutCount=len(held))
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',report['selectedPasses'],report['fixedPasses'],report['nominalPasses'],len(held))

if __name__=='__main__':main()
