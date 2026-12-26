"""Bounded native feasibility: original free-base G1, regulation-height hoop.
No live state edits, no learned claim. The only static scene edit is hoop x.
"""
from pathlib import Path
import argparse, hashlib, json, math, xml.etree.ElementTree as ET
import mujoco as mj
import numpy as np

ROOT=Path(__file__).resolve().parents[2]
XML=ROOT/'public/arena/g1-basketball-dribble.xml'
INIT=ROOT/'public/arena/g1-basketball-carry.json'
MODEL_SHA='19d001dad70997e4095a27d204b8276939749a373d5d75292be2c26195d9fbcd'
INIT_SHA='9315dfa1a600776fd3c841867c1d0b112099e378f32c24bb436f690109df0c83'
HOOP=np.array([1.3,0.,3.05])
DT=.002
DURATION=4.8
# Frozen pilot bank: scaled-shot transfer, faster same swing, deeper raise,
# and coordinated shallow extension. No post-outcome candidate selection.
PILOT=[
 ('neutral',None,None,None,False),
 ('prior-scaled-swing',-1.8,1.8,.45,False),
 ('faster-scaled-swing',-1.8,1.8,.22,False),
 ('greater-shoulder-raise',-2.3,1.8,.20,False),
 ('coordinated-shallow-extension',-2.1,1.65,.22,True),
]
def sha(b):return hashlib.sha256(b).hexdigest()
def ease(x):
 x=min(1.,max(0.,x));return x*x*(3-2*x)
def load():
 raw=XML.read_bytes();init=INIT.read_bytes()
 if sha(raw)!=MODEL_SHA or sha(init)!=INIT_SHA:raise ValueError('source hash mismatch')
 tree=ET.fromstring(raw);hoop=tree.find(".//body[@name='sports_hoop']")
 assert list(map(float,hoop.get('pos').split()))==[12.425,0.,3.05]
 hoop.set('pos','1.3 0 3.05')
 b=ET.tostring(tree,encoding='utf-8')
 m=mj.MjModel.from_xml_string(b.decode())
 assert (m.nq,m.nv,m.nu,m.neq)==(43,41,29,0)
 assert np.allclose(m.opt.gravity,[0,0,-9.81]) and m.opt.timestep==DT
 ball=m.geom('sports_ball').id
 assert abs(m.geom_size[ball,0]-.12)<1e-9 and abs(m.body_mass[m.geom_bodyid[ball]]-.62)<1e-9
 return m,json.loads(init),sha(b)
def run(m,initial,entry):
 label,pitch,elbow,swing_s,extension=entry
 d=mj.MjData(m);d.qpos[:]=initial['initialQpos'];d.qvel[:]=initial['initialQvel'];d.ctrl[:]=initial['initialCtrl'];mj.mj_forward(m,d)
 ready=d.ctrl.copy();target=ready.copy()
 if pitch is not None:
  for o in (15,22):target[o],target[o+3]=pitch,elbow
  if extension:
   for o in (0,6):target[o],target[o+3],target[o+4]=-.03,.06,-.03
 assert np.all(target>=m.actuator_ctrlrange[:,0]) and np.all(target<=m.actuator_ctrlrange[:,1])
 ball=m.geom('sports_ball').id; floor=m.geom('floor').id
 hands={m.geom(f'{side}_rubber_hand_contact').id for side in ('left','right')}
 wrist_bodies={m.body(f'{side}_wrist_yaw_link').id for side in ('left','right')}
 anatomical={i for i in range(m.ngeom) if m.geom_bodyid[i] in wrist_bodies}
 hoop_geoms={i for i in range(m.ngeom) if m.geom_bodyid[i]==m.body('sports_hoop').id}
 # Hoop/base physical contact identified separately; only rim/board allowed.
 hoop_allowed={i for i in hoop_geoms if 'post' not in (mj.mj_id2name(m,mj.mjtObj.mjOBJ_GEOM,i) or '')}
 pads={m.geom(f'{side}_contact_{i}').id for side in ('left','right') for i in range(4)}
 first_floor=None;first_forbidden=None;first_hoop=None;last_hand=None;release=None;cross=None
 hold_both=0;hold_total=0;hold_min_load=float('inf');max_force=0.;force_excess=0.
 min_root=1.;max_tilt=0.;max_apex=float(d.qpos[38]);peak_vz=float(d.qvel[37]);peak_height_time=0.
 max_free_gravity_error=0.;free_samples=0;valid=True;prev_pos=d.qpos[36:39].copy();prev_vz=float(d.qvel[37]);prev_clear=False
 acquisition_end=None
 for i in range(round(DURATION/DT)):
  t=i*DT
  s=ease((t-.6)/(swing_s or .45)) if pitch is not None else 0.
  r=ease((t-1.45)/1.0) if pitch is not None else 0.
  d.ctrl[:]=ready+(target-ready)*s*(1-r)
  mj.mj_step(m,d)
  now=float(d.time);pos=d.qpos[36:39].copy();vel=d.qvel[35:38].copy();tilt=2*math.acos(min(1.,abs(float(d.qpos[3]))))
  named_forces={h:0. for h in hands};touch=False;any_ball_contact=False;final_pads=set()
  for j,ct in enumerate(d.contact[:d.ncon]):
   if ct.dist>0:continue
   pair={ct.geom1,ct.geom2}
   if floor in pair:final_pads.update(pair&pads)
   if ball not in pair:continue
   any_ball_contact=True;other=next(iter(pair-{ball}))
   f=np.zeros(6);mj.mj_contactForce(m,d,j,f);normal=float(f[0])
   if other in anatomical:
    touch=True;max_force=max(max_force,normal)
    if other in hands:named_forces[other]+=normal
   elif other==floor:
    if first_floor is None:first_floor=now
   elif other in hoop_allowed:
    if first_hoop is None:first_hoop=now
   else:
    if first_forbidden is None:first_forbidden={'timeS':now,'geom':mj.mj_id2name(m,mj.mjtObj.mjOBJ_GEOM,other)}
  if .4<=t<.6:
   hold_total+=1;hold_both+=int(min(named_forces.values())>.05);hold_min_load=min(hold_min_load,min(named_forces.values()))
  if i==round(.6/DT)-1:
   acquisition_end={'bothLoadedFraction':hold_both/max(1,hold_total),'minPalmLoadN':hold_min_load,'footPads':len(final_pads),'ballSpeedMps':float(np.linalg.norm(vel)),'rootSpeed':float(np.linalg.norm(d.qvel[:6]))}
  if touch:
   last_hand=now;release=None
  elif release is None and last_hand is not None and t>=.6:
   release={'timeS':now,'positionM':pos.tolist(),'velocityMps':vel.tolist(),'lastHandTimeS':last_hand}
  if not any_ball_contact and prev_clear and first_floor is None:
   max_free_gravity_error=max(max_free_gravity_error,abs((float(vel[2])-prev_vz)/DT+9.81));free_samples+=1
  if cross is None and prev_pos[2]>HOOP[2]>=pos[2]:
   f=(prev_pos[2]-HOOP[2])/(prev_pos[2]-pos[2]);xy=(prev_pos+f*(pos-prev_pos))[:2]
   offset=float(np.linalg.norm(xy-HOOP[:2]));cross={'timeS':now,'xyM':xy.tolist(),'offsetM':offset,'sinceHandS':None if last_hand is None else now-last_hand,'noPriorFloorOrForbidden':first_floor is None and first_forbidden is None}
  if pos[2]>max_apex:max_apex=float(pos[2]);peak_height_time=now
  peak_vz=max(peak_vz,float(vel[2]));min_root=min(min_root,float(d.qpos[2]));max_tilt=max(max_tilt,tilt)
  force_excess=max(force_excess,float(np.max(np.maximum(m.actuator_forcerange[:,0]-d.actuator_force,d.actuator_force-m.actuator_forcerange[:,1]))))
  prev_pos=pos;prev_vz=float(vel[2]);prev_clear=not any_ball_contact
  if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or abs(now-(i+1)*DT)>1e-5 or d.qpos[2]<.45:
   valid=False;break
 valid=bool(valid and not any(w.number for w in d.warning) and abs(d.time-DURATION)<1e-5)
 final={'rootHeightM':float(d.qpos[2]),'rootTiltRad':tilt,'rootSpeed':float(np.linalg.norm(d.qvel[:6])),'footPads':len(final_pads)}
 acquired=bool(acquisition_end and acquisition_end['bothLoadedFraction']==1 and acquisition_end['footPads']==8 and acquisition_end['ballSpeedMps']<.02 and acquisition_end['rootSpeed']<.02 and (first_floor is None or first_floor>.6) and (first_forbidden is None or first_forbidden['timeS']>.6))
 recovered=bool(valid and min_root>=.68 and max_tilt<=.20 and final['rootHeightM']>=.74 and final['rootTiltRad']<=.15 and final['rootSpeed']<=.1 and final['footPads']>=6 and force_excess<=1e-6)
 scored=bool(valid and acquired and cross and cross['sinceHandS'] is not None and cross['sinceHandS']>=.02 and cross['offsetM']<=.093 and cross['noPriorFloorOrForbidden'])
 return {'label':label,'command':{'shoulderPitchRad':pitch,'elbowRad':elbow,'swingS':swing_s,'shallowLegExtension':extension},'valid':valid,'acquired':acquired,'acquisition':acquisition_end,'released':bool(release and d.time-release['lastHandTimeS']>=.02),'release':release,'peakBallHeightM':max_apex,'peakBallHeightTimeS':peak_height_time,'peakVerticalBallSpeedMps':peak_vz,'firstFloorS':first_floor,'firstForbidden':first_forbidden,'firstHoopS':first_hoop,'crossing':cross,'freeFlightGravitySamples':free_samples,'maxFreeFlightGravityErrorMps2':max_free_gravity_error,'peakHandNormalN':max_force,'actuatorForceExcessN':force_excess,'minimumRootHeightM':min_root,'maximumRootTiltRad':max_tilt,'final':final,'scored':scored,'recovered':recovered,'qualified':scored and recovered,'elapsedS':float(d.time)}
def evaluate():
 m,initial,model_sha=load();cases=[run(m,initial,c) for c in PILOT]
 return {'schema':1,'kind':'g1-regulation-hoop-bounded-feasibility','engine':'native MuJoCo '+mj.__version__,'device':'cpu','sourceModelSha256':MODEL_SHA,'initialCarryContractSha256':INIT_SHA,'modifiedModelSha256':model_sha,'hoopCenterM':HOOP.tolist(),'onlyStaticModelEdit':'sports_hoop x 12.425 -> 1.3m; exact 3.05m height, rim and board retained','ballRadiusM':.12,'ballMassKg':.62,'gravityMps2':[0.,0.,-9.81],'clearanceRadiusM':.093,'durationS':DURATION,'modelDynamics':{'nq':m.nq,'nv':m.nv,'nu':m.nu,'neq':m.neq,'dt':DT},'cases':cases}
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);a=p.parse_args()
 result=evaluate();a.report.parent.mkdir(parents=True,exist_ok=True);a.report.write_text(json.dumps(result,indent=2,allow_nan=False)+'\n')
 for r in result['cases']:print(r['label'],r['qualified'],r['acquired'],r['recovered'],r['peakBallHeightM'],r['release'],r['firstForbidden'],flush=True)
