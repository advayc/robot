"""Independent real moving paddle grip, not replayed trajectories."""
from __future__ import annotations
import argparse,json,math,hashlib
from pathlib import Path
import numpy as np,mujoco as mj
from .physics import PaddleGrip

def face_court(snap):
    # Yaw is an explicitly provided initial world heading at the old physical
    # cold setup, not a rotation during an episode. The actual walking actor
    # subsequently drives the free base and gravity/contact.
    q,v,u,p,prior,f=snap;q=q.copy();v=v.copy();R=np.array([[0,-1,0],[1,0,0],[0,0,1.]])
    quat=np.empty(4);mj.mju_mulQuat(quat,np.array([math.sqrt(.5),0,0,math.sqrt(.5)]),q[3:7]);q[3:7]=quat;q[:3]=R@q[:3];v[:3]=R@v[:3];return q,v,u,p,prior,f

def moving(g,snap,center,twist,angle=0.,active=True,speed=.12):
    return g.trial(snap,center,1,1.1 if active else .25,thumb1=-.8 if active else 0.,close=.1,seconds=7.,min_hold=4.5,command=[speed,0,0],seated_gate=True,arm_release=True,face_twist_deg=twist,angle_deg=angle,yaw_invariant_recovery=True)

def main():
    p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--output',required=True);p.add_argument('--seed',type=int,default=135611);a=p.parse_args()
    g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);snap=face_court(g.prepare(.25,thumb1=0.));rng=np.random.default_rng(a.seed);rows=[]
    for i in range(12):
        center=np.array([.114,.028,-.004])+rng.uniform(-1,1,3)*np.array([.0005,.00045,.0008]);twist=float(30+rng.uniform(-2,2));angle=float(rng.uniform(-.6,.6));speed=float(rng.uniform(.105,.135))
        active=moving(g,snap,center,twist,angle,True,speed);fixed=moving(g,snap,center,twist,angle,False,speed)
        rows.append({'index':i,'active':active,'fixed':fixed});print(i,active['qualified'],fixed.get('physicalHold',False),flush=True)
    summary={'trials':len(rows),'activeQualified':sum(x['active']['qualified'] for x in rows),'fixedPhysicalHold':sum(x['fixed'].get('physicalHold',False) for x in rows),'initialRejected':sum(x['active'].get('failure')=='deep initial overlap' for x in rows)}
    report={'schemaVersion':1,'modelSha256':hashlib.sha256(g.xml.encode()).hexdigest(),'seed':a.seed,'summary':summary,'trials':rows,'scope':'Native physical seeded moving free paddle grip; not autonomous pickup, return or rally.'};Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print(summary,flush=True)
if __name__=='__main__':main()
