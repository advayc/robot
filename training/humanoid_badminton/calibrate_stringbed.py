"""Independent actual stringbed/shuttle restitution material calibration.

Reference: Effect of the Pull and Diameter String of Badminton Racket Based
on Coeffisient of Restitution Value, JNSMR (2016),
https://journal.walisongo.ac.id/index.php/JNSMR/article/view/1639
reports shuttlecock drop restitution around 0.374--0.541 at tested tensions.
A fixed horizontal physical material jig is *only* for contact calibration,
not the held-racket skill. No outgoing velocities are written. Settings
that inject numerical energy are rejected. A bounded physically plausible
parameter is locked before sports trials; this is not equipment certification.
"""
from __future__ import annotations
import argparse,json
from pathlib import Path
from xml.etree import ElementTree as E
import mujoco as mj
import numpy as np
from .env import XML,DRAG,ANG_DRAG,PRESSURE
SOURCE=E.parse(XML).getroot()
CALIBRATED_TC=.020
CALIBRATED_DAMP=.22
DT=.005

def trial(dt,tc,damping,drop,offset=(0.,0.),override=True,initial_speed=None):
    root=E.Element('mujoco',model='stringbed material calibration fixed jig')
    E.SubElement(root,'option',timestep=str(dt),gravity='0 0 -9.81',integrator='Euler',iterations='10',ls_iterations='20')
    asset=E.SubElement(root,'asset');world=E.SubElement(root,'worldbody')
    source=E.fromstring(E.tostring(SOURCE))
    for n in ('racket_flat_stringbed','shuttle_feather_envelope'):asset.append(next(x for x in source.find('asset') if x.get('name')==n))
    E.SubElement(world,'geom',name='racket_face',type='mesh',mesh='racket_flat_stringbed',pos='0 0 .5',contype='2',conaffinity='4',friction='.4 .01 .001',solref='.004 .38',solimp='.96 .99 .002')
    shuttle=next(x for x in source.iter('body') if x.get('name')=='sports_shuttle')
    shuttle.set('pos',f'{offset[0]} {offset[1]} {drop+.5}');world.append(shuttle)
    if override:
        contact=E.SubElement(root,'contact')
        for n in ('shuttle_cork','shuttle_skirt'):
            E.SubElement(contact,'pair',geom1='racket_face',geom2=n,condim='3',solref=f'{tc} {damping}',solimp='.96 .99 .002',friction='.4 .4 .01 .001 .001')
    m=mj.MjModel.from_xml_string(E.tostring(root,encoding='unicode'));d=mj.MjData(m);d.qvel[2]=-float(initial_speed or 0.);mj.mj_forward(m,d)
    bid=m.body('sports_shuttle').id;face=m.geom('racket_face').id
    pre=None;after=None;depth=0.;last=False;touch_count=0
    for _ in range(round(3/dt)):
        v=d.qvel[:3].copy();f=-DRAG*np.linalg.norm(v)*v;av=np.empty(6)
        mj.mj_objectVelocity(m,d,mj.mjtObj.mjOBJ_BODY,bid,av,0)
        off=d.xmat[bid].reshape(3,3)@PRESSURE;d.xfrc_applied[bid,:3]=f;d.xfrc_applied[bid,3:]=np.cross(off,f)-ANG_DRAG*av[:3]
        mj.mj_step(m,d);touch=False
        for c in d.contact[:d.ncon]:
            if face in (c.geom1,c.geom2) and c.dist<=0:touch=True;depth=max(depth,-c.dist)
        if touch:
            if pre is None:pre=float(-v[2])
            touch_count+=1
        if last and not touch and d.qvel[2]>0:after=float(d.qvel[2]);break
        last=touch
        if d.qpos[2]<.3:break
    return {'dt':dt,'tc':tc,'damping':damping,'drop':drop,'offset':list(offset),'override':override,**({'initialSpeedMps':float(initial_speed)} if initial_speed is not None else {}),'incidentSpeedMps':pre,'reboundSpeedMps':after,
            'COR':None if not pre or after is None else after/pre,'penetrationM':float(depth),'touchTicks':touch_count,'valid':not any(w.number for w in d.warning)}

def main():
    p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--refined',action='store_true');p.add_argument('--refined2',action='store_true');a=p.parse_args()
    dt,tc,damping=(.002,.015,.26) if a.refined2 else (.002,.010,.22) if a.refined else (DT,CALIBRATED_TC,CALIBRATED_DAMP)
    train=[trial(dt,tc,damping,h) for h in (.5,1.,1.5,2.)]
    prior=[trial(dt,tc,damping,h,override=False) for h in (.5,1.,1.5,2.)]
    bank=[(.58,(.015,0)),(.88,(-.022,.015)),(1.22,(.02,-.028)),(1.72,(-.032,.022)),(2.08,(.028,.028)),(2.32,(-.015,-.026))] if a.refined2 else [(.65,(.01,0)),(.95,(-.03,.01)),(1.35,(.025,-.02)),(1.85,(-.04,.025)),(2.15,(.03,.03)),(2.45,(-.02,-.03))] if a.refined else [(.75,(0,0)),(1.25,(.02,0)),(1.75,(0,-.025)),(2.25,(-.03,.02)),(1.10,(.04,-.03)),(1.60,(-.04,.025))]
    holdouts=[trial(dt,tc,damping,h,offset) for h,offset in bank]
    qualified=all(x['valid'] and x['COR'] is not None and .28<=x['COR']<=.65 and x['penetrationM']<.025 for x in train+holdouts)
    report={'sourceReference':'https://journal.walisongo.ac.id/index.php/JNSMR/article/view/1639','experimentalDropCORRange':[.374,.541],
            'selectedPhysicalSettings':{'physicsDt':dt,'contactTimeConstant':tc,'contactDampingRatio':damping,'solimp':[.96,.99,.002],'pairFriction':[.4,.4,.01,.001,.001]},
            'priorMaterial':prior,'calibration':train,'independentDrops':holdouts,'qualified':qualified,
            'scope':'Simplified static material jig. No manually set rebound velocity, no scoring tweaks, no certified equipment claim.'}
    Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))
if __name__=='__main__':main()
