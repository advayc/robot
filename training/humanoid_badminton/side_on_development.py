import json,math
from pathlib import Path
from xml.etree import ElementTree as E
import numpy as np,mujoco as mj
from training.humanoid_badminton.grip_probe import Grip
from training.humanoid_badminton.free_racket_strike import FreeStrike,NET_Y,COURT_X
from training.humanoid_badminton.env import XML,DRAG,ANG_DRAG,PRESSURE,z_to,CLEARANCE_RADIUS,NET_TOP
P='reports/volleyball/receive-set/';g=Grip(P+'articulated-court.xml',P+'articulated-compatibility.json','public/policies/unitree-g1');snap=g.prepare(.25,thumb1=0.)
q,v,u,phase,prior,f=snap;q=q.copy();v=v.copy();R=np.diag([-1.,-1.,1.]);quat=np.empty(4);mj.mju_mulQuat(quat,np.array([0.,0.,0.,1.]),q[3:7]);q[3:7]=quat;q[:3]=R@q[:3];v[:3]=R@v[:3];snap=(q,v,u,phase,prior,f);e=FreeStrike(g,'reports/sports/badminton-learning/side-on/material-qualified.json');rows=[];states={}
root=E.Element('mujoco');E.SubElement(root,'option',timestep='.0005',gravity='0 0 -9.81',integrator='Euler',iterations='10',ls_iterations='20');asset=E.SubElement(root,'asset');world=E.SubElement(root,'worldbody');src=E.parse(XML).getroot();asset.append(next(x for x in src.find('asset') if x.get('name')=='shuttle_feather_envelope'));net=next(b for b in src.iter('body') if b.get('name')=='sports_net');net.set('pos',f'{COURT_X} {NET_Y} 0');net.set('quat','0.7071067811865476 0 0 0.7071067811865475');world.append(net);shuttle=next(b for b in src.iter('body') if b.get('name')=='sports_shuttle');world.append(shuttle);m=mj.MjModel.from_xml_string(E.tostring(root,encoding='unicode'));d=mj.MjData(m);bid=m.body('sports_shuttle').id;ns={m.geom(n).id for n in ('net','net_post_left','net_post_right')}
def ball_forward(serve,t):
 mj.mj_resetData(m,d);d.qpos[:3]=serve['position'];d.qpos[3:7]=z_to(-np.asarray(serve['velocity']));d.qvel[:3]=serve['velocity'];mj.mj_forward(m,d);old=d.qpos[:3].copy();cross=None;nh=False
 for i in range(round(t/.0005)):
  v=d.qvel[:3].copy();f=-DRAG*np.linalg.norm(v)*v;av=np.empty(6);mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_BODY,bid,av,0);off=d.xmat[bid].reshape(3,3)@PRESSURE;d.xfrc_applied[bid,:3]=f;d.xfrc_applied[bid,3:]=np.cross(off,f)-ANG_DRAG*av[:3];mj.mj_step(m,d);p=d.qpos[:3].copy()
  if cross is None and old[1]>NET_Y>=p[1]:
   fac=(NET_Y-old[1])/(p[1]-old[1]);cross=float(old[2]+fac*(p[2]-old[2])-NET_TOP-CLEARANCE_RADIUS)
  if any(ct.dist<=0 and bool({ct.geom1,ct.geom2}&ns) for ct in d.contact[:d.ncon]):nh=True
  old=p
 return d.qpos[:3].copy(),d.qvel[:3].copy(),cross,nh
for item in json.load(open('/tmp/badminton-side-on-candidates.json'))[:20]:
 speed,twist=item['speed'],item['twist'];key=(speed,twist)
 if key not in states:
  move=g.trial(snap,[.115,.028,-.006],1,1.1,thumb1=-.8,close=.1,seconds=7.,min_hold=4.5,command=[0,-speed,0],seated_gate=True,arm_release=True,face_twist_deg=twist,yaw_invariant_recovery=True);states[key]=(move,g.last_measured_state)
 move,state=states[key]
 if not move['qualified']:continue
 serve=dict(item['serve']);pos,vel,_,_=ball_forward(serve,item['predictedTime']);serve['position']=(np.asarray(serve['position'])+np.asarray(item['predictedContactPoint'])-pos).tolist();pos,vel,cross,nh=ball_forward(serve,item['predictedTime']);err=np.linalg.norm(pos-item['predictedContactPoint']);print('BALL',err,cross,nh,np.round(vel,2),flush=True)
 if err>.025 or cross is None or cross<=.015 or nh or np.linalg.norm(vel)>11.3:continue
 r=e.trial(state,serve,item['params'],strict_impact=True);rows.append({'candidate':item,'physicalMoveGrip':move,'ballOnlyResidualM':float(err),'ballOnlyIncomingClearanceM':cross,**r});print('ACTUAL',len(rows),r['activePhysicalRacketContact'],r['firstContactPair'],r['actualImpactPassivity'],r['impactRelativeNormal'],r['legalReturn'],r['clearanceM'],r['landing'],flush=True);Path('/tmp/badminton-side-on-actual.json').write_text(json.dumps(rows,indent=2))
 if r['legalReturn']:print('LEGAL',serve,item['params'],flush=True);break
print('FINAL',len(rows),sum(x['legalReturn'] for x in rows),flush=True)
