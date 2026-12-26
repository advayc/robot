# Separate research model: no learned catching claim.
import sys, argparse, hashlib
from pathlib import Path
parser=argparse.ArgumentParser(description='Passive foam receiving with exact source-derived articulated hands and official learned standing.')
parser.add_argument('--lab-root',type=Path,required=True,help='Checkout containing the pinned articulated hand source')
parser.add_argument('--output',type=Path,default=Path('reports/g1-foam-articulated-official-prepare-failure.json'))
args=parser.parse_args()
lab_xml=args.lab_root/'reports/volleyball/receive-set/articulated-court.xml'
assert hashlib.sha256(lab_xml.read_bytes()).hexdigest()=='e01040c833e46a1387366d0b577d6012a15ab59e6a92524d8e4f50109830d308'
sys.path.insert(0,str(args.lab_root.resolve()))
from training.volleyball_residual.teacher import Teacher
from training.volleyball_residual.articulated_hands import SplitActor
import numpy as np,mujoco as mj,xml.etree.ElementTree as ET,json
from scipy.optimize import minimize
r=ET.parse(lab_xml).getroot()
ball=r.find("worldbody/body[@name='volleyball']/geom");ball.set('size','.0889');ball.set('mass','.14');ball.set('solref','.035 .65');ball.set('solimp','.8 .95 .001')
pair=r.find("contact/pair[@geom2='volleyball']");pair.set('solref','.035 .65');pair.set('solimp','.8 .95 .001')
m=mj.MjModel.from_xml_string(ET.tostring(r,encoding='unicode')); t=Teacher(Path('public/policies/unitree-g1'))
fingers={m.actuator(i).name:float(m.key_ctrl[0,i]) for i in range(29,43)}
d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0)
c=SplitActor(m,t,fingers);ball=m.geom('volleyball').id;j=m.joint('volleyball_free');bq=int(j.qposadr[0]);bv=int(j.dofadr[0]);k=mj.MjData(m)
arms=np.array([[t.names.index(side+'_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')]for side in ('left','right')])
geoms=[[i for i in range(m.ngeom) if m.geom(i).name.startswith(s) and ('_hand_' in m.geom(i).name or '_articulated_palm' in m.geom(i).name)]for s in ('left','right')]
def telemetry(d):
 tilt=2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])));force=np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1));feet=set();hand=set();other=set()
 for ct in d.contact:
  a,b=map(int,ct.geom);na,nb=m.geom(a).name,m.geom(b).name
  if 'floor' in (na,nb):
   o=nb if na=='floor' else na
   if '_foot' in o:feet.add(o.split('_')[0])
  if ball in (a,b):
   g=b if a==ball else a
   n=m.geom(g).name
   if g in geoms[0]:hand.add('left')
   elif g in geoms[1]:hand.add('right')
   else:other.add(n)
 return tilt,force,feet,hand,other
def drive(c,d,target=None,curl=0.,cap=4.):
 c.controls(d,np.zeros(3,np.float32))
 if target is not None:
  a=c.prior.copy();want=(target-t.default[arms])/t.scale[arms];a[arms]+=np.clip(want-a[arms],-cap,cap);c.prior=a.copy();d.ctrl[c.a]=t.default+t.scale*a
 for n,x in fingers.items():
  v=x
  if 'index' in n or 'middle' in n: v=(1 if n.startswith('right') else -1)*curl
  if '_thumb_2_' in n:v=(1 if n.startswith('left') else -1)*curl
  d.ctrl[m.actuator(n).id]=np.clip(v,*m.joint(n).range)
def snap(d,c):return (d.qpos.copy(),d.qvel.copy(),d.ctrl.copy(),c.prior.copy(),c.phase)
def reset(s):
 q,v,u,prior,phase=s;d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=prior.copy();c.phase=phase;return d,c
for _ in range(150):
 drive(c,d)
 for i in range(4):mj.mj_step(m,d)
s=snap(d,c);base=d.qpos[c.q[arms]].copy();print('BASE',base.tolist(),flush=True)
def prepare(params):
 p,e,roll,wr,wp,wy=params;d,c=reset(s)
 target=np.array([[p,roll,0,e,wr,wp,wy],[p,-roll,0,e,-wr,wp,-wy]])
 for i in range(250):
  x=min(1,(i+1)/170);g=x*x*(3-2*x);drive(c,d,base+(target-base)*g)
  for j in range(4):
   mj.mj_step(m,d)
   if d.qpos[2]<.71 or telemetry(d)[0]>.22:return None
 drift=np.linalg.norm(d.qpos[:2]-s[0][:2]);print('PREP',params,'drift',drift,'arm',d.qpos[c.q[arms]].tolist(),flush=True)
 if drift>.22:return None
 return snap(d,c),target
def place(s0):
 k.qpos[:]=s0[0];k.qvel[:]=s0[1];k.ctrl[:]=s0[2];mj.mj_forward(m,k)
 palms=[m.geom('left_articulated_palm').id,m.geom('right_articulated_palm').id]
 mid=k.geom_xpos[palms].mean(0)
 def distances(xyz):
  k.qpos[bq:bq+3]=xyz;mj.mj_forward(m,k)
  ds=[];nz=[]
  for gs in geoms:
   opts=[]
   for g in gs:
    seg=np.zeros(6);dist=mj.mj_geomDistance(m,k,g,ball,.6,seg);v=xyz-seg[:3];v/=max(1e-9,np.linalg.norm(v));opts.append((dist,v[2]))
   a,b=min(opts);ds.append(a);nz.append(b)
  return np.array(ds),np.array(nz)
 def objective(xyz):
  ds,nz=distances(xyz);return np.sum((ds+.0003)**2)*100+np.sum(np.maximum(0,.28-nz)**2)*.03
 a=minimize(objective,mid+[.045,0,.085],method='Nelder-Mead',bounds=[(mid[0]-.1,mid[0]+.2),(mid[1]-.04,mid[1]+.04),(mid[2]-.05,mid[2]+.2)],options={'maxiter':140})
 ds,nz=distances(a.x);return a.x,ds,nz
def trial(prepared,offset,drop,curl):
 s0,target=prepared;d,c=reset(s0);xyz,ds,nz=place(s0)
 if np.max(np.abs(ds))>.01:return {'reason':'no close cradle','distance':ds.tolist(),'normalZ':nz.tolist()}
 d.qpos[bq:bq+3]=xyz+np.array(offset)+[0,0,drop];d.qvel[bv:bv+6]=0;mj.mj_forward(m,d)
 init=telemetry(d);first=None;dual=None;longest=0;run=0;other=set();peak=0.;force=0.;minz=2.;support=0
 if init[3] or init[4]:return {'reason':'initial contact'}
 for i in range(500):
  if i%4==0:
   x=0 if dual is None else min(1,(i-dual)*.005/.12)
   drive(c,d,target,curl*x*x*(3-2*x))
  mj.mj_step(m,d);til,fr,feet,hand,o=telemetry(d);other.update(o);peak=max(peak,til);force=max(force,fr);minz=min(minz,d.qpos[2]);support+=bool(feet)
  if hand and first is None:first=i+1
  if len(hand)==2:
   if dual is None:dual=i
   run+=1;longest=max(longest,run)
  else:run=0
  if 'floor'in other or minz<.71 or peak>.22:break
 result=dict(drop=drop,curl=curl,initial=xyz.tolist(),distance=ds.tolist(),normalZ=nz.tolist(),first=first,longest=longest*.005,end=d.qpos[bq:bq+3].tolist(),speed=float(np.linalg.norm(d.qvel[bv:bv+3])),other=sorted(other),feet=sorted(feet),hand=sorted(hand),force=float(force),peak=float(peak),support=support/(i+1),minz=float(minz),actualFingerExcursion=max(abs(float(d.qpos[m.joint(n).qposadr[0]])-x) for n,x in fingers.items()))
 result['passed']=bool(first and longest>=200 and len(hand)==2 and len(feet)==2 and not other and result['speed']<.08 and peak<.18 and minz>.72 and force<=1.000001 and d.qpos[bq+2]>.45)
 return result
rows=[]
for p in [(-.85,1.5,0,.6,-.30,-.18),(-.65,1.4,.05,.6,0,0),(-.55,1.3,0,.8,-.2,0),(-.40,1.1,.08,.6,-.2,0),(-.65,1.2,0,-.6,.3,0),(-.4,.8,.1,-.6,.3,0)]:
 pre=prepare(p)
 if pre:
  for curl in [.4,.8,1.2]:
   rr=trial(pre,[0,0,0],.02,curl);rows.append({'params':p,**rr});print('TRIAL',rows[-1],flush=True)
 else:rows.append({'params':p,'reason':'prepare not stable'})
args.output.write_text(json.dumps({'labModelSha256':hashlib.sha256(lab_xml.read_bytes()).hexdigest(),'scope':'Official actor 5ms; all six prepared cradle poses failed balance envelope; no catch performed','rows':rows},indent=2)+'\n')
