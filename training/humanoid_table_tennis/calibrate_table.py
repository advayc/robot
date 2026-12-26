import itertools,math,json
from pathlib import Path
import numpy as np,mujoco as mj
from xml.etree import ElementTree as E
from training.humanoid_table_tennis.physics import *
def drop(tc,dr,dt=.001,h=.30,x=0,y=1.6):
 root=E.Element('mujoco');E.SubElement(root,'option',timestep=str(dt),gravity='0 0 -9.81',integrator='Euler',iterations='10',ls_iterations='20');world=E.SubElement(root,'worldbody');add_table(world);add_ball(world,(x,y,TABLE_Z+BALL_RADIUS+h));c=E.SubElement(root,'contact');E.SubElement(c,'pair',geom1='tabletop',geom2='table_tennis_ball',solref=f'{tc} {dr}',solimp='.96 .99 .002',condim='3',friction='.18 .18 .006 .001 .001')
 m=mj.MjModel.from_xml_string(E.tostring(root,encoding='unicode'));d=mj.MjData(m);mj.mj_forward(m,d);b=m.body('sports_ball').id;ball=m.geom('table_tennis_ball').id;table=m.geom('tabletop').id;hit=False;after=False;height=0;pre=None;post=None;depth=0.
 for i in range(round(1.5/dt)):
  v=d.qvel[2];drag(m,d,b,0);mj.mj_step(m,d);contact=[c for c in d.contact[:d.ncon] if {c.geom1,c.geom2}=={ball,table} and c.dist<=0]
  if contact:
   if not hit:pre=-v
   hit=True;depth=max(depth,max(-c.dist for c in contact))
  if hit and not contact and d.qvel[2]>0:
   if not after:post=float(d.qvel[2]);after=True
   height=max(height,float(d.qpos[2]-TABLE_Z-BALL_RADIUS))
  if after and d.qvel[2]<0:break
 return {'timeConstant':tc,'damping':dr,'dt':dt,'dropHeight':h,'xy':[x,y],'bounceHeight':height,'COR':None if pre is None or post is None else post/pre,'maxPenetration':depth,'valid':not any(w.number for w in d.warning)}
def main():
 import argparse
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--fine',action='store_true');p.add_argument('--direct-energy',action='store_true');a=p.parse_args()
 if a.direct_energy:
  rows=[];dt=.00025;train_h=[.15,.3,.8,1.4,2.2]
  def energy(r):return r['valid'] and r['COR'] is not None and 0<r['COR']<=1.000001 and r['bounceHeight']<=r['dropHeight']+1e-6 and r['maxPenetration']<.012
  for k,b in itertools.product([800000,1200000,1800000],[35,45,55,65,75,90,105]):
   rs=[drop(-k,-b,dt,h) for h in train_h];reg=rs[1];rows.append({'stiffness':k,'damping':b,'cases':rs,'passed':all(map(energy,rs)) and .23<=reg['bounceHeight']<=.26,'score':abs(reg['bounceHeight']-.245)})
  rows.sort(key=lambda r:(not r['passed'],r['score']));c=rows[0]
  if not c['passed']:raise RuntimeError('No physical table material passed energy calibration')
  k,b=c['stiffness'],c['damping'];pairs=[(-.34,1.15),(.43,1.38),(-.50,1.79),(.33,2.78),(-.42,3.08),(.48,3.31)];hold=[drop(-k,-b,dt,.3,x,y) for x,y in pairs];stress=[drop(-k,-b,dt,h,x,y) for h,(x,y) in zip([.22,.45,.65,1.,1.8,2.5],pairs)];doc={'sourceReference':'https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39','targetBounceMeters':[.23,.26],'tableDropHeightM':.3,'material':{'directStiffness':k,'directDamping':b,'physicsDt':dt},'calibration':c['cases'][1],'energyCalibration':c['cases'],'independentDrops':hold,'independentEnergyStress':stress,'qualified':all(map(energy,c['cases']+hold+stress)) and all(.23<=x['bounceHeight']<=.26 for x in hold),'allCalibrationCandidates':rows,'scope':'Distinct direct passive finer physical solver table material, official drop plus broader actual energy conservation. No manual velocity edits.'};Path(a.output).write_text(json.dumps(doc,indent=2)+'\n');print(doc['material'],doc['qualified']);return
 if a.fine:
  dt=.00025;rows=[drop(tc,dr,dt) for tc,dr in itertools.product([.001,.002,.003,.004,.005,.006,.008,.01],[.04,.06,.08,.10,.12,.14,.16,.18])];q=[x for x in rows if .23<=x['bounceHeight']<=.26 and x['COR'] is not None and x['COR']<=1 and x['maxPenetration']<.010];q.sort(key=lambda x:abs(x['bounceHeight']-.245))
  if not q:raise RuntimeError('No physical calibration passed table bounce')
  c=q[0];tc,dr=c['timeConstant'],c['damping'];pairs=[(-.34,1.15),(.43,1.38),(-.50,1.79),(.33,2.78),(-.42,3.08),(.48,3.31)]
  hold=[drop(tc,dr,dt,.3,x,y) for x,y in pairs];doc={'sourceReference':'https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39','targetBounceMeters':[.23,.26],'tableDropHeightM':.3,'material':{'timeConstant':tc,'damping':dr,'physicsDt':dt},'calibration':c,'independentDrops':hold,'qualified':all(.23<=x['bounceHeight']<=.26 and x['COR']<=1 and x['valid'] and x['maxPenetration']<.01 for x in hold),'scope':'Distinct fine physical solver table rebound; no manual velocity edits.'};Path(a.output).write_text(json.dumps(doc,indent=2)+'\n');print(doc['material'],doc['qualified']);return
 tc,dr,dt=.005,.12,.001
 train=drop(tc,dr,dt)
 independent=[drop(tc,dr,dt,.30,x,y) for x,y in [(-.35,1.10),(.45,1.35),(-.52,1.75),(.32,2.75),(-.40,3.05),(.50,3.30)]]
 qualified=all(r['valid'] and .23<=r['bounceHeight']<=.26 and r['COR'] is not None and r['COR']<=1 and r['maxPenetration']<.01 for r in [train]+independent)
 report={'sourceReference':'https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39','targetBounceMeters':[.23,.26],'tableDropHeightM':.30,'material':{'timeConstant':tc,'damping':dr,'physicsDt':dt},'calibration':train,'independentDrops':independent,'qualified':qualified,'scope':'Native physical table-drop numerical material calibration, not equipment certification.'}
 open(a.output,'w').write(json.dumps(report,indent=2)+'\n');print(report)
if __name__=='__main__':main()
