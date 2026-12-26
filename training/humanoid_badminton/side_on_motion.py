import math,json,itertools
import numpy as np,mujoco as mj
from pathlib import Path
from training.humanoid_badminton.grip_probe import Grip
from training.humanoid_badminton.free_racket_strike import FreeStrike
P='reports/volleyball/receive-set/';g=Grip(P+'articulated-court.xml',P+'articulated-compatibility.json','public/policies/unitree-g1');snap=g.prepare(.25,thumb1=0.)
q,v,u,phase,prior,f=snap;q=q.copy();v=v.copy();R=np.diag([-1.,-1.,1.]);quat=np.empty(4);mj.mju_mulQuat(quat,np.array([0.,0.,0.,1.]),q[3:7]);q[3:7]=quat;q[:3]=R@q[:3];v[:3]=R@v[:3];snap=(q,v,u,phase,prior,f);e=FreeStrike(g,'reports/sports/badminton-learning/side-on/material-qualified.json');rows=[]
for speed,twist in itertools.product([.24,.28,.31],[-20,-40,-60]):
 move=g.trial(snap,[.115,.028,-.006],1,1.1,thumb1=-.8,close=.1,seconds=7.,min_hold=4.5,command=[0,-speed,0],seated_gate=True,arm_release=True,face_twist_deg=twist,yaw_invariant_recovery=True)
 if not move['qualified']:print('MOVE FAIL',speed,twist,move.get('failure'),flush=True);continue
 state=g.last_measured_state;print('MOVE',speed,twist,np.round(g.data.site('racket_center').xpos,3),flush=True)
 # Actual force-limited whole-body arm swing after physical approach, and
 # counterbalance. No score/feed test; real net collision remains enabled.
 for roll,pitch,should,left in [(0,0,-1.7,.5),(-.30,-.30,-1.9,.8),(.30,-.30,-1.9,.8),(0,-.25,-2.15,.8)]:
  p=[0,roll,pitch,0,should,.12,.32,left,-.08,-.05];r=e.trial(state,{'position':[4,5,3],'velocity':[0,0,-.1]},p);good=r['retainedGrip'] and r['recovered'] and not r['robotNetContact'] and not r['racketNetContact'];best=None;score=0.
  for tr in r['trace']:
   n=np.array(tr['racketNormal']);n*=np.sign(n[1]);x=tr['racketCenter'];v=tr['racketVelocity']
   if good and .20<tr['t']<.85 and .5<x[1]<.95 and x[2]>.8 and n[1]>.25 and n[2]>.45 and v[2]>.6:
    sc=x[2]+.4*x[1]+.3*n[2]+.2*v[2]
    if sc>score:score=sc;best=tr
  rows.append({'speed':speed,'twist':twist,'move':move,'good':good,'score':score,'best':best,**r});print('ACT',speed,twist,p[:5],good,round(score,2),round(r['maxRacketHeightM'],3),np.round(best['racketNormal'],3) if best else None,flush=True)
 Path('/tmp/badminton-side-on-motion.json').write_text(json.dumps(rows,indent=2))
