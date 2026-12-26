"""Benign simulation-only free vertical foam-ball receiving; no attachment."""
import xml.etree.ElementTree as ET,copy,numpy as np,mujoco as mj,json,argparse,hashlib
from scipy.optimize import minimize
from pathlib import Path
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--sports-model',type=Path,required=True)
parser.add_argument('--articulated-model',type=Path,required=True)
parser.add_argument('--output',type=Path,default=Path('reports/g1-foam-articulated-highgain-catch-failure.json'))
args=parser.parse_args();src=args.sports_model;lab=args.articulated_model
assert hashlib.sha256(src.read_bytes()).hexdigest()=='19d001dad70997e4095a27d204b8276939749a373d5d75292be2c26195d9fbcd'
assert hashlib.sha256(lab.read_bytes()).hexdigest()=='e01040c833e46a1387366d0b577d6012a15ab59e6a92524d8e4f50109830d308'
r=ET.parse(src).getroot();h=ET.parse(lab).getroot()
om=mj.MjModel.from_xml_string(src.read_text());od=mj.MjData(om);mj.mj_resetDataKeyframe(om,od,0)
rm=r.find('worldbody/body[@name="sports_hoop"]');
if rm is not None:r.find('worldbody').remove(rm)
ball=r.find('worldbody/body[@name="sports_ball"]');ball.set('pos','3 0 .0889')
g=ball.find('geom');g.set('size','.0889');g.set('mass','.14');g.set('solref','.035 .65');g.set('solimp','.8 .95 .001')
inertia=ball.find('inertial')
if inertia is not None:inertia.set('mass','.14');inertia.set('diaginertia',' '.join([str(.4*.14*.0889**2)]*3))
for pair in r.find('contact').findall('pair'):
 if 'sports_ball' in [pair.get('geom1'),pair.get('geom2')]:pair.set('solref','.035 .65');pair.set('solimp','.8 .95 .001')
r.remove(r.find('keyframe'))
for side in ['left','right']:
 w=r.find(f'.//body[@name="{side}_wrist_yaw_link"]');hw=h.find(f'.//body[@name="{side}_wrist_yaw_link"]')
 w.remove(w.find('inertial'));w.insert(0,copy.deepcopy(hw.find('inertial')))
 for g in list(w.findall('geom')):w.remove(g)
 for g in hw.findall('geom'):
  if g.get('name')==side+'_articulated_palm':w.append(copy.deepcopy(g))
 for b in hw.findall('body'):
  if '_hand_' in b.get('name',''):w.append(copy.deepcopy(b))
 for a in h.find('asset').findall('mesh'):
  if a.get('name','').startswith(side+'_hand_') and r.find(f'asset/mesh[@name="{a.get("name")}"]') is None:r.find('asset').append(copy.deepcopy(a))
 for a in h.find('actuator'):
  if a.get('joint','').startswith(side+'_hand_'):r.find('actuator').append(copy.deepcopy(a))
m=mj.MjModel.from_xml_string(ET.tostring(r,encoding='unicode'));d=mj.MjData(m)
for i in range(om.njnt):
 o=om.joint(i);n=m.joint(o.name);length=7 if om.jnt_type[i]==mj.mjtJoint.mjJNT_FREE else 1
 d.qpos[n.qposadr[0]:n.qposadr[0]+length]=od.qpos[o.qposadr[0]:o.qposadr[0]+length]
for i in range(om.nu):d.ctrl[m.actuator(om.actuator(i).name).id]=od.ctrl[i]
fingers={}
for i in range(29,43):
 n=m.actuator(i).name;j=m.joint(n);value=(1 if n.startswith('left') else -1)*1.05 if '_thumb_1_' in n else 0.
 value=np.clip(value,*j.range);d.qpos[j.qposadr[0]]=value;d.ctrl[i]=value;fingers[n]=float(value)
ball=m.geom('sports_ball').id;j=m.joint('sports_ball_free');bq=int(j.qposadr[0]);bv=int(j.dofadr[0]);d.qpos[bq:bq+3]=[3,0,.0889]
key=ET.SubElement(r,'keyframe');ET.SubElement(key,'key',name='init',qpos=' '.join(map(str,d.qpos)),ctrl=' '.join(map(str,d.ctrl)))
xml=ET.tostring(r,encoding='unicode');m=mj.MjModel.from_xml_string(xml);d=mj.MjData(m);k=mj.MjData(m)
assert (m.nq,m.nv,m.nu,m.neq)==(57,55,43,0)
spec=json.load(open('public/embodiments/g1.json'));home=np.array(spec['home']);foot_names=set(sum(spec['footGroups'].values(),[]));act={m.actuator(i).name:i for i in range(m.nu)}
geoms=[[i for i in range(m.ngeom) if m.geom(i).name.startswith(s) and ('_hand_' in m.geom(i).name or '_articulated_palm' in m.geom(i).name)]for s in ('left','right')]
def telemetry(d):
 tilt=2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])));force=np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1));feet=set();hands=set();other=set()
 for ct in d.contact:
  a,b=map(int,ct.geom);na,nb=m.geom(a).name,m.geom(b).name
  if 'floor' in (na,nb):
   o=nb if na=='floor' else na
   if o in foot_names:feet.add(o.split('_')[0])
  if ball in (a,b):
   g=b if a==ball else a
   n=m.geom(g).name
   if g in geoms[0]:hands.add('left')
   elif g in geoms[1]:hands.add('right')
   else:other.add(n)
 return tilt,force,feet,hands,other
def drive(d,target,curl=0.):
 d.ctrl[:29]=target
 for n,x in fingers.items():
  v=x
  if 'index' in n or 'middle' in n:v=(1 if n.startswith('right') else -1)*curl
  if '_thumb_2_' in n:v=(1 if n.startswith('left') else -1)*curl
  d.ctrl[act[n]]=np.clip(v,*m.joint(n).range)
def snapshot(d):return d.qpos.copy(),d.qvel.copy(),d.ctrl.copy()
def reset(s):
 d=mj.MjData(m);d.qpos[:],d.qvel[:],d.ctrl[:]=s;mj.mj_forward(m,d);return d
mj.mj_resetDataKeyframe(m,d,0)
for _ in range(1500):drive(d,home);mj.mj_step(m,d)
s=snapshot(d)
def prepare(params,pre_curl=0.):
 p,e,roll,wr,wp,wy=params;d=reset(s);target=home.copy()
 for side,sign in [('left',1),('right',-1)]:
  for n,v in [('shoulder_pitch',p),('elbow',e),('shoulder_roll',sign*roll),('shoulder_yaw',0),('wrist_roll',sign*wr),('wrist_pitch',wp),('wrist_yaw',sign*wy),('hip_pitch',-.15),('knee',.3),('ankle_pitch',-.15)]:target[act[f'{side}_{n}_joint']]=v
 for i in range(1500):
  x=min(1,(i+1)/1000);g=x**3*(10+x*(-15+6*x));drive(d,home+(target-home)*g,pre_curl*g);mj.mj_step(m,d)
  if d.qpos[2]<.71 or telemetry(d)[0]>.22:return None
 return snapshot(d),target,pre_curl
def place(s0):
 k.qpos[:],k.qvel[:],k.ctrl[:]=s0;mj.mj_forward(m,k)
 palms=[m.geom('left_articulated_palm').id,m.geom('right_articulated_palm').id]
 mid=k.geom_xpos[palms].mean(0)
 def distances(xyz):
  k.qpos[bq:bq+3]=xyz;mj.mj_forward(m,k);ds=[];nz=[]
  for gs in geoms:
   opts=[]
   for g in gs:
    seg=np.zeros(6);dist=mj.mj_geomDistance(m,k,g,ball,.6,seg);v=xyz-seg[:3];v/=max(1e-9,np.linalg.norm(v));opts.append((dist,v[2]))
   a,b=min(opts);ds.append(a);nz.append(b)
  return np.array(ds),np.array(nz)
 def objective(xyz):
  ds,nz=distances(xyz);return np.sum((ds+.0003)**2)*100+np.sum(np.maximum(0,.35-nz)**2)*.04
 a=minimize(objective,mid+[.07,0,.085],method='Nelder-Mead',bounds=[(mid[0]-.13,mid[0]+.25),(mid[1]-.045,mid[1]+.045),(mid[2]-.05,mid[2]+.20)],options={'maxiter':160})
 ds,nz=distances(a.x);return a.x,ds,nz
def trial(pre,drop,curl,offset=(0,0,0)):
 s0,target,pre_curl=pre;d=reset(s0);xyz,ds,nz=place(s0)
 if np.max(np.abs(ds))>.009:return {'reason':'no close cradle','distances':ds.tolist(),'normals':nz.tolist()}
 d.qpos[bq:bq+3]=xyz+np.array(offset)+[0,0,drop];d.qvel[bv:bv+6]=0;mj.mj_forward(m,d)
 init=telemetry(d);first=None;dual=None;longest=0;run=0;other=set();peak=0.;force=0.;minz=2.;support=0
 if init[3] or init[4]:return {'reason':'initial contact'}
 for i in range(1250):
  x=0 if dual is None else min(1,(i-dual)*.002/.15)
  drive(d,target,pre_curl+(curl-pre_curl)*x*x*(3-2*x));mj.mj_step(m,d);til,fr,feet,hand,o=telemetry(d);other.update(o);peak=max(peak,til);force=max(force,fr);minz=min(minz,d.qpos[2]);support+=bool(feet)
  if hand and first is None:first=i+1
  if len(hand)==2:
   if dual is None:dual=i
   run+=1;longest=max(longest,run)
  else:run=0
  if 'floor'in other or minz<.71 or peak>.22:break
 result=dict(drop=drop,preCurl=pre_curl,curl=curl,initial=xyz.tolist(),distance=ds.tolist(),normalZ=nz.tolist(),first=first,longest=longest*.002,end=d.qpos[bq:bq+3].tolist(),speed=float(np.linalg.norm(d.qvel[bv:bv+3])),other=sorted(other),feet=sorted(feet),hand=sorted(hand),force=float(force),peak=float(peak),support=support/(i+1),minz=float(minz),actualFingerExcursion=max(abs(float(d.qpos[m.joint(n).qposadr[0]])-x) for n,x in fingers.items()))
 result['passed']=bool(first and longest>=500 and len(hand)==2 and len(feet)==2 and not other and result['speed']<.08 and peak<.18 and minz>.72 and force<=1.000001 and d.qpos[bq+2]>.45)
 return result
rows=[]
for p in [(-.85,1.5,0,.6,-.30,-.18),(-.65,1.4,.05,.6,0,0),(-.55,1.3,0,.8,-.2,0),(-.4,1.1,.08,.6,-.2,0),(-.65,1.2,0,-.6,.3,0),(-.4,.8,.1,-.6,.3,0)]:
 pre=prepare(p)
 if pre:
  for curl in [.4,.8,1.2]:
   rr=trial(pre,.02,curl);rows.append({'params':p,**rr});print('TRIAL',rows[-1],flush=True)
 else:rows.append({'params':p,'reason':'prepare not stable'});print('FAIL PREP',p,flush=True)
for p in [(-.65,1.4,.05,.6,0,0),(-.65,1.2,0,-.6,.3,0),(-.85,1.5,0,.6,-.30,-.18),(-.55,1.3,0,.8,-.2,0)]:
 for pre_curl in [.35,.65]:
  pre=prepare(p,pre_curl)
  if pre:
   rr=trial(pre,.015,1.05);rows.append({'params':p,**rr});print('PRECURLED',rows[-1],flush=True)
  else:rows.append({'params':p,'preCurl':pre_curl,'reason':'prepare not stable'})
args.output.write_text(json.dumps({'sportsModelSha256':hashlib.sha256(src.read_bytes()).hexdigest(),'labModelSha256':hashlib.sha256(lab.read_bytes()).hexdigest(),'scope':'Separate source-derived 2ms high-gain free-body pose simulation, 43 original force-limited servos; no learned skill claim','rows':rows},indent=2)+'\n')
