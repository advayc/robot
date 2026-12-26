"""Export exact cold physical grip reset and matched native moving/fixed bank.

No replayed robot trajectories, no pre-rendered motion. Includes the real
settled initial state, exact actuator targets and source actor ABI; browser
WASM must solve every subsequent tick itself. Initial invalid penetration
cases are retained and rejected, not filtered.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .grip_probe import Grip,sha
from .official_residual_env import DEFAULT_ASSETS,ACTOR_SHA
from .qualify_moving_grip import main as _unused

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--moving-report',required=True);p.add_argument('--output-dir',required=True);a=p.parse_args()
    e=Grip(a.articulated_model,a.articulated_report,a.assets);snap=e.prepare(.25,thumb1=0.);d=e.data
    raw=json.loads(Path(a.moving_report).read_text())
    if raw['freeRacketModelSha256']!=hashlib.sha256(e.xml.encode()).hexdigest():raise ValueError('Exact physical model required')
    cases=[];results=[]
    for i,entry in enumerate(raw['trials']):
        initial=entry['result']['initial'];center=initial['center'];sign=initial['sign'];ang=initial['angleDegrees'];cmd=entry['command']
        phase,prior,fingers=e.reset(snap,center,sign,ang)
        initial_state={'qpos':d.qpos.tolist(),'qvel':d.qvel.tolist(),'ctrl':d.ctrl.tolist(),'phase':phase,'prior':prior.tolist()}
        targets={'active':e.targets(fingers,1.1,0.,None,-.8),'fixed':e.targets(fingers,.25,0.,None,0.)}
        cases.append({'id':f"{entry['split']}-{i}",'split':entry['split'],'center':center,'sign':sign,'angleDegrees':ang,'command':cmd,
                      'initial':initial_state,'fingerInitial':fingers,'fingerTargets':targets,'nativeInitialDeepOverlap':initial['deepOverlap']})
        row={'id':cases[-1]['id'],'split':entry['split'],'command':cmd}
        for mode,(curl,thumb1) in [('active',(1.1,-.8)),('fixed',(.25,0.))]:
            r=e.trial(snap,center,sign,curl,thumb1=thumb1,close=.1,angle_deg=ang,seconds=7.,min_hold=4.5,command=cmd,seated_gate=True,arm_release=True)
            v=np.asarray(cmd[:2]);speed=float(np.linalg.norm(v));motion=r.get('movementDisplacementM')
            projection=0. if motion is None else float(np.asarray(motion[:2])@v/speed)
            qualified=bool(r['qualified'] and projection>=3*speed*.4 and min(r.get('movementSupportedSwings',[0,0]))>=2 and r.get('movementSupportTicks',0)>=450)
            row[mode]={'qualifiedMovingGrip':qualified,'projectionM':projection,'result':r}
        results.append(row)
        print(row['id'],row['active']['qualifiedMovingGrip'],row['fixed']['result'].get('physicalHold'),flush=True)
    output=Path(a.output_dir);output.mkdir(parents=True,exist_ok=True)
    (output/'free-racket-grip.xml').write_text(e.xml)
    contract={'schemaVersion':1,'kind':'actual-free-racket-moving-grip','modelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),'actorSha256':ACTOR_SHA,
              'articulatedSourceModelSha256':sha(a.articulated_model),'articulatedSourceReportSha256':sha(a.articulated_report),
              'physicsDt':.005,'policyDt':.02,'seconds':7.,'minHoldSeconds':4.5,'closeSeconds':.1,'seatingSeconds':.5,'armReleaseStart':.8,'armReleaseDuration':1.3,
              'moveStartSeconds':2.5,'moveEndSeconds':5.5,'actorJointNames':e.a.names,'defaultJointPos':e.a.default.tolist(),'actionScale':e.a.scale.tolist(),
              'fingerNames':list(e.finger.keys()),'rightFingerNames':list(e.right.keys()),'armTarget':e.arm_target.tolist(),'cases':cases}
    (output/'free-racket-grip.json').write_text(json.dumps(contract,indent=2)+'\n')
    summary={}
    for split in ('narrow','broad'):
        rs=[r for r in results if r['split']==split]
        summary[split]={'trials':len(rs),'activeQualifiedMovingGrip':sum(r['active']['qualifiedMovingGrip'] for r in rs),'fixedPhysicalHold':sum(bool(r['fixed']['result'].get('physicalHold')) for r in rs),'activeInitialRejected':sum(bool(r['active']['result']['initial']['deepOverlap']) for r in rs)}
    (output/'free-racket-grip-native.json').write_text(json.dumps({'modelSha256':contract['modelSha256'],'summary':summary,'results':results},indent=2)+'\n');print(summary)
if __name__=='__main__':main()
