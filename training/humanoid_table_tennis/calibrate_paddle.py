"""Native physical paddle rubber contact calibration (fixed jig only).

Experimental source Araki et al., IJTTS 3, Collisional properties of ball-racket
interactions, Fig. 5: normal restitution vs incident velocity. Use its
reported fit, capped at 1, as a broad physical reference. This simplified
single material is not a spin/material certification. Never set outgoing
ball velocity or exploit numerical energy gain.
"""
from __future__ import annotations
import argparse,json,itertools
from pathlib import Path
from xml.etree import ElementTree as E
import numpy as np,mujoco as mj
from .physics import add_ball,drag,BALL_RADIUS
REFERENCE='https://sasportssience.blob.core.windows.net/ijtts/IJTTS_3_pdf%20files/IJTTS_3_17_49_Araki_Collisional.pdf#page=11'
def reference(v):return min(1.,9.86*(v*100.)**(-.392))
def trial(tc,dr,speed,xy=(0.,0.),dt=.001):
    root=E.Element('mujoco');E.SubElement(root,'option',timestep=str(dt),gravity='0 0 -9.81',integrator='Euler',iterations='10',ls_iterations='20');world=E.SubElement(root,'worldbody')
    E.SubElement(world,'geom',name='paddle_red',type='cylinder',pos='0 0 .5',size='.078 .0025',contype='1',conaffinity='5',rgba='.75 .06 .08 1');add_ball(world,(xy[0],xy[1],.5+.0025+BALL_RADIUS+.065));c=E.SubElement(root,'contact');E.SubElement(c,'pair',geom1='paddle_red',geom2='table_tennis_ball',solref=f'{tc} {dr}',solimp='.96 .99 .002',condim='3',friction='.5 .5 .01 .001 .001')
    m=mj.MjModel.from_xml_string(E.tostring(root,encoding='unicode'));d=mj.MjData(m);d.qvel[2]=-speed;mj.mj_forward(m,d);b=m.body('sports_ball').id;pre=None;after=None;last=False;depth=0.
    for k in range(round(.8/dt)):
        v=float(d.qvel[2]);drag(m,d,b,0);mj.mj_step(m,d);contact=[c for c in d.contact[:d.ncon] if c.dist<=0];touch=bool(contact)
        if touch:
            if pre is None:pre=-v
            depth=max(depth,max(-c.dist for c in contact))
        if last and not touch and d.qvel[2]>0:after=float(d.qvel[2]);break
        last=touch
        if d.qpos[2]<.3:break
    cor=None if pre is None or after is None else after/pre;return {'initialSpeed':speed,'xy':list(xy),'incidentSpeed':pre,'reboundSpeed':after,'COR':cor,'referenceCOR':None if pre is None else reference(pre),'depthM':depth,'valid':not any(w.number for w in d.warning)}
def gate(r):return bool(r['valid'] and r['COR'] is not None and .0<r['COR']<=1.000001 and abs(r['COR']-r['referenceCOR'])<=.22 and r['depthM']<.012)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('--output',required=True);ap.add_argument('--direct-fine',action='store_true');a=ap.parse_args();bank=[]
    if a.direct_fine:
        dt=.00025
        for k,b in itertools.product([800000,1200000,1800000,2600000,4000000],[75,100,125,150,180,220,260,320]):
            rs=[trial(-k,-b,v,dt=dt) for v in (3.,5.,7.,10.)];score=sum((x['COR']-x['referenceCOR'])**2 if x['COR'] is not None and x['COR']<=1.000001 else 1. for x in rs);bank.append({'stiffness':k,'damping':b,'cases':rs,'passed':all(map(gate,rs)),'score':score})
        bank.sort(key=lambda x:(not x['passed'],x['score']));best=bank[0]
        fresh=[(3.5,(.016,.015)),(4.7,(-.019,-.022)),(6.3,(.027,-.019)),(7.7,(-.015,.028)),(9.1,(.027,.019)),(10.9,(-.029,.016))];hold=[trial(-best['stiffness'],-best['damping'],v,xy,dt=dt) for v,xy in fresh];doc={'reference':REFERENCE,'material':{'directStiffness':best['stiffness'],'directDamping':best['damping'],'physicsDt':dt},'calibration':best['cases'],'independent':hold,'qualified':all(map(gate,best['cases']+hold)),'allCalibrationCandidates':bank,'scope':'Distinct finer solver/direct passive material; no manual rebound state, not certification.'};Path(a.output).write_text(json.dumps(doc,indent=2)+'\n');print(doc['material'],doc['qualified']);return
    for tc,dr in itertools.product([.003,.004,.005,.006,.008,.01],[.08,.1,.12,.14,.16,.18,.2,.25,.3]):
        rs=[trial(tc,dr,v) for v in (3.,5.,7.,10.)];score=sum((x['COR']-x['referenceCOR'])**2 if x['COR'] is not None and x['COR']<=1.000001 else 1. for x in rs);bank.append({'tc':tc,'dr':dr,'cases':rs,'passed':all(map(gate,rs)),'score':score})
    bank.sort(key=lambda x:(not x['passed'],x['score']));c=bank[0];holdout=[trial(c['tc'],c['dr'],v,p) for v,p in [(3.6,(.02,.01)),(4.4,(-.03,.015)),(6.4,(.012,-.028)),(8.2,(-.028,-.025)),(9.2,(.035,.02)),(11.,(-.02,.032))]]
    prior=[trial(.005,.3,v) for v in (3.,5.,7.,10.)];qualified=c['passed'] and all(map(gate,holdout));doc={'reference':REFERENCE,'material':{'timeConstant':c['tc'],'damping':c['dr'],'physicsDt':.001},'prior':prior,'calibration':c['cases'],'independent':holdout,'qualified':qualified,'allCalibrationCandidates':bank,'scope':'Actual static contact jig; no outbound velocity changes, no certified rubber or spin performance.'};Path(a.output).write_text(json.dumps(doc,indent=2)+'\n');print('selected',doc['material'],'qualified',qualified,'prior',[round(x['COR'],3) if x['COR'] else None for x in prior],'new',[round(x['COR'],3) if x['COR'] else None for x in holdout],flush=True)
if __name__=='__main__':main()
