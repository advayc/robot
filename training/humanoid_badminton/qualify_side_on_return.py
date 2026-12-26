"""Narrow actual side-on free-racket net-lob return qualification.

One selected physical development candidate is frozen. Each new context
reconstructs actual moving grip and footwork from source actor, then a distinct
cold feed. Live exact ONNX Runtime WASM actor drives the native strike solver;
matched passive controls use identical measured state/feed. Strict interval
relative-normal impact passivity, actual cork/face contact, net and legal
landing criteria remain mandatory. No future trajectory playback or policy
training claim.
"""
from __future__ import annotations
import argparse,json,hashlib,math
from pathlib import Path
import numpy as np,mujoco as mj
from .grip_probe import Grip
from .free_racket_strike import FreeStrike
from training.humanoid_table_tennis.diagnose_same_actor import SameActor

def face_side(snap):
    # Provided physical cold-heading orientation, not a state change during
    # locomotion: robot faces world -X, right hand near world +Y net.
    q,v,u,phase,prior,f=snap;q=q.copy();v=v.copy();R=np.diag([-1.,-1.,1.]);quat=np.empty(4);mj.mju_mulQuat(quat,np.array([0.,0.,0.,1.]),q[3:7]);q[3:7]=quat;q[:3]=R@q[:3];v[:3]=R@v[:3];return q,v,u,phase,prior,f

def move_grip(g,snap,center,speed,twist,angle=0.):
    r=g.trial(snap,center,1,1.1,thumb1=-.8,close=.1,seconds=7.,min_hold=4.5,command=[0,-speed,0],seated_gate=True,arm_release=True,face_twist_deg=twist,angle_deg=angle,yaw_invariant_recovery=True)
    movement=r.get('movementDisplacementM');support=r.get('movementSupportedSwings') or [0,0];r['qualifiedActualMovingGrip']=bool(r['qualified'] and movement is not None and np.linalg.norm(movement[:2])>=.20 and min(support)>=2)
    return r

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material-report',required=True);p.add_argument('--calibration',required=True);p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=245617);a=p.parse_args()
    cal=Path(a.calibration);bank=json.loads(cal.read_text());chosen=next((r for r in bank if r['legalReturn'] and r['strictImpactEnergyGate'] and r['actualImpactPassivity']),None)
    if chosen is None:raise RuntimeError('Actual passive-material legal return required')
    c=chosen['candidate'];speed=float(c['speed']);twist=float(c['twist']);params=chosen['params'];base=chosen['serve'];center=np.array([.115,.028,-.006]);g=Grip(a.articulated_model,a.articulated_report,a.assets);source=g.a;snap=face_side(g.prepare(.25,thumb1=0.));ref=move_grip(g,snap,center,speed,twist)
    if not ref['qualifiedActualMovingGrip']:raise RuntimeError('Exact actual moving qualification failed')
    head0=g.data.site('racket_center').xpos.copy();refstate=g.last_measured_state;same=SameActor(source,str(Path(a.assets)/'velocity.onnx'));g.a=same;e=FreeStrike(g,a.material_report);nominal=e.trial(refstate,base,params,strict_impact=True)
    print('NOMINAL SAME LIVE ACTOR',nominal['legalReturn'],nominal['clearanceM'],nominal['impactRelativeNormal'],flush=True)
    if not nominal['legalReturn']:same.close();raise RuntimeError('Exact nominal with canonical live ONNX actor failed')
    rng=np.random.default_rng(a.seed);rows=[]
    try:
        for i in range(12):
            g.a=source;center2=center+rng.uniform(-1,1,3)*np.array([.00025,.00018,.0004]);twist2=twist+float(rng.uniform(-.6,.6));angle=float(rng.uniform(-.25,.25));move=move_grip(g,snap,center2,speed,twist2,angle)
            if not move['qualifiedActualMovingGrip']:
                rows.append({'index':i,'movingGrip':move,'active':None,'passive':None});print(i,'moving initial reject',flush=True);continue
            head=g.data.site('racket_center').xpos.copy();pos=np.array(base['position'])+head-head0+rng.uniform(-1,1,3)*np.array([.007,.006,.010]);vel=np.array(base['velocity'])+rng.uniform(-1,1,3)*np.array([.045,.035,.060]);serve={'position':pos.tolist(),'velocity':vel.tolist()};state=g.last_measured_state;cold={k:v.tolist() if hasattr(v,'tolist') else v for k,v in state.items()};g.a=same
            active=e.trial(state,serve,params,strict_impact=True);passive=e.trial(state,serve,[0,0,0,0,0,.12,.32],strict_impact=True);rows.append({'index':i,'movingGrip':move,'initialMeasuredMovingGripState':cold,'active':active,'passive':passive});print(i,active['legalReturn'],active['actualImpactPassivity'],active['clearanceM'],passive['legalReturn'],flush=True)
        summary={'trials':len(rows),'actualMovingGrips':sum(r['movingGrip']['qualifiedActualMovingGrip'] for r in rows)}
        for label in ('active','passive'):
            rs=[r[label] for r in rows if r[label] is not None];summary[label]={'legalReturn':sum(r['legalReturn'] for r in rs),'trueCorkFace':sum(r['activePhysicalRacketContact'] and set(r['firstContactPair'] or [])=={'shuttle_cork','racket_face'} for r in rs),'actualImpactPassivity':sum(r['actualImpactPassivity'] for r in rs),'retainedGrip':sum(r['retainedGrip'] for r in rs),'recovered':sum(r['recovered'] for r in rs)}
        refcold={k:v.tolist() if hasattr(v,'tolist') else v for k,v in refstate.items()};report={'schemaVersion':1,'modelSha256':hashlib.sha256(e.xml.encode()).hexdigest(),'actorSha256':hashlib.sha256((Path(a.assets)/'velocity.onnx').read_bytes()).hexdigest(),'materialReportSha256':e.material_sha,'calibrationSha256':hashlib.sha256(cal.read_bytes()).hexdigest(),'seed':a.seed,'nominal':{'movingGrip':ref,'initialMeasuredMovingGripState':refcold,'result':nominal},'summary':summary,'independent':rows,'scope':'Narrow staged physically moving free racket, strict legal return, live source actor; not a learned rally or browser proof.'};Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print(summary,flush=True)
    finally:same.close()
if __name__=='__main__':main()
