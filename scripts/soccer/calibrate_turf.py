"""Independently calibrate a rigid-sphere soccer/turf contact proxy to FIFA
underside rebound evidence. Not equipment/field certification; no robot
control or optimization against people. No actual ball state writes after reset.
"""
import mujoco as mj,numpy as np,json,math
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'.cache/soccer';R=.11;M=.43;I=2/3*M*R*R
DT=.005
def model(solref,rolling=.003):
 s=' '.join(map(str,solref))
 xml=f'<mujoco><option timestep="{DT}" gravity="0 0 -9.81" iterations="10" ls_iterations="20"/><worldbody><geom name="floor" type="plane" size="100 100 .05"/><body name="ball" pos="0 0 {R}"><freejoint/><inertial pos="0 0 0" mass="{M}" diaginertia="{I} {I} {I}"/><geom name="ball" type="sphere" size="{R}" mass="0" condim="6" friction=".65 .008 {rolling}" solref="{s}" solimp=".95 .99 .001"/></body></worldbody><contact><pair geom1="floor" geom2="ball" condim="6" friction=".65 .65 .008 {rolling} {rolling}" solref="{s}" solimp=".95 .99 .001"/></contact></mujoco>'
 return mj.MjModel.from_xml_string(xml)
def drop(solref,height=2.):
 m=model(solref);d=mj.MjData(m);d.qpos[2]=height+R;mj.mj_forward(m,d)
 first=None;left=None;second=None;apex=R;minz=2.;impactV=None;exitV=None;was_contact=False
 for i in range(1200):
  vz=float(d.qvel[2]);mj.mj_step(m,d);contact=bool(d.ncon)
  if first is None and contact:first=i;impactV=vz
  if first is not None:
   minz=min(minz,float(d.qpos[2]))
   if not contact and was_contact and left is None:left=i;exitV=float(d.qvel[2])
   if left is not None:
    apex=max(apex,float(d.qpos[2]))
    if contact and not was_contact:second=i;break
  was_contact=contact
 acoustic=1.23*((second-first)*DT-.025)**2 if second is not None else 0
 return dict(solref=solref,undersideReleaseM=height,undersideApexM=apex-R,acousticHeightM=acoustic,firstImpactTick=first,secondImpactTick=second,peakCompressionM=max(0,R-minz),impactSpeed=impactV,exitSpeed=exitV)
def roll(solref,rolling,start_speed):
 m=model(solref,rolling);d=mj.MjData(m);d.qvel[:]=[start_speed,0,0,0,start_speed/R,0];mj.mj_forward(m,d)
 stop=None;peakz=R
 for i in range(6000):
  mj.mj_step(m,d);peakz=max(peakz,float(d.qpos[2]))
  if abs(d.qvel[0])<.015:
   stop=(i+1)*DT;break
 return dict(rolling=rolling,startSpeed=start_speed,stopTimeS=stop,lengthM=float(d.qpos[0]),peakHeightM=peakz)
if __name__=='__main__':
 import argparse
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--robust',action='store_true')
 args=parser.parse_args()
 if args.robust:
  candidates=[]
  settings=[(-k,-float(b)) for k in [5000,7500,10000,15000,20000,25000,35000] for b in np.arange(10,71,2)]
  settings += [(tc,float(dr)) for tc in [.02,.025,.03,.035,.04,.045,.05] for dr in np.arange(.08,.31,.005)]
  for sr in settings:
   row=drop(sr)
   if .6<=row['undersideApexM']<=.85:
    rr=[drop(sr,h) for h in [1.99,2,2.01]]
    if all(.6<=x['undersideApexM']<=.85 and .6<=x['acousticHeightM']<=.85 and x['peakCompressionM']<=.04 for x in rr):candidates.append((sr,rr))
  candidates.sort(key=lambda pair:max(abs(x['undersideApexM']-.725)for x in pair[1])+max(abs(x['acousticHeightM']-.725)for x in pair[1]))
  (OUT/'turf-robust-candidates.json').write_text(json.dumps(candidates,indent=2));print('robust material candidates',len(candidates));raise SystemExit
 rows=[]
 for tc in (.02,.025,.03,.04):
  for dr in (.05,.08,.12,.16,.20,.25):
   r=drop((tc,dr));rows.append(r);print(r,flush=True)
 for k in (5000,10000,20000,35000):
  for b in (4,8,12,18,25):
   r=drop((-k,-b));rows.append(r);print(r,flush=True)
 turf=[x for x in rows if .60<=x['undersideApexM']<=.85 and .60<=x['acousticHeightM']<=.85 and x['peakCompressionM']<.04]
 concrete=[x for x in rows if 1.42<=x['undersideApexM']<=1.48 and x['peakCompressionM']<.04]
 print('TURF CANDIDATES',turf,'CONCRETE',concrete,flush=True)
 (OUT/'turf-drop-development.json').write_text(json.dumps(rows,indent=2))
