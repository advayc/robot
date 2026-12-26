"""Official licensed Unitree pretrained simulation-only velocity policy baseline.
Pinned artifact 9f77178 exact ONNX and matching reference model. No hardware.
"""
from pathlib import Path
import json,hashlib,xml.etree.ElementTree as ET
import numpy as np,onnx,mujoco as mj
from onnx.reference import ReferenceEvaluator
P=Path(__file__).resolve().parents[1]/'public/policies/unitree-g1'
p=P/'velocity.onnx';model=onnx.load(p);meta={x.key:x.value for x in model.metadata_props}
assert hashlib.sha256(p.read_bytes()).hexdigest()=='2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28'
weights={i.name:onnx.numpy_helper.to_array(i) for i in model.graph.initializer}
policy_names=meta['joint_names'].split(',');default=np.array(meta['default_joint_pos'].split(','),dtype=np.float32);scale=np.array(meta['action_scale'].split(','),dtype=np.float32)
cfg=json.load(open(P/'manifest.json'));assert cfg['jointNames']==policy_names and np.allclose(cfg['actionScale'],scale)
def policy(obs):
 x=(obs-weights['obs_normalizer._mean'])/weights['onnx::Div_24']
 for n in (0,2,4,6):
  x=x@weights[f'mlp.{n}.weight'].T+weights[f'mlp.{n}.bias']
  if n<6:x=np.where(x>0,x,np.expm1(np.minimum(0,x)))
 return x.reshape(29)
ref=ReferenceEvaluator(model)
for i in range(8):
 x=np.random.default_rng(i).normal(0,.1,(1,98)).astype(np.float32)
 a=policy(x);b=ref.run(None,{'obs':x})[0][0]
 assert np.max(np.abs(a-b))<1e-5,(a,b)
xml=(P/'physics.xml').read_text();assert hashlib.sha256(xml.encode()).hexdigest()==cfg['modelSha256']
m=mj.MjModel.from_xml_string(xml);d=mj.MjData(m)
assert (m.nq,m.nv,m.nu,m.neq)==(36,35,29,0) and m.opt.timestep==.005
qadr=np.array([m.joint(name).qposadr[0] for name in policy_names]);vadr=np.array([m.joint(name).dofadr[0] for name in policy_names])
trn=np.array([policy_names.index(m.joint(int(m.actuator_trnid[i,0])).name) for i in range(m.nu)])
for i,a in enumerate(trn):
 assert abs(m.actuator_gainprm[i,0]-float(meta['joint_stiffness'].split(',')[a]))<.002
 assert abs(m.actuator_biasprm[i,2]+float(meta['joint_damping'].split(',')[a]))<.002
assert np.all(m.actuator_forcelimited)
floor=m.geom('floor').id;footids=[[m.geom(f'{s}_foot{i}_collision').id for i in range(1,8)] for s in ['left','right']]
def eval_cmd(cmd,seconds=8):
 cmd=np.array(cmd,dtype=np.float32)
 mj.mj_resetDataKeyframe(m,d,0)
 first=d.qpos[:3].copy();last=np.zeros(29,np.float32);phase=0.;v=[];peakt=0.;minz=2;fr=0;foot_swings=[0,0];alternating=[False,False];contact_prev=[False,False]
 states=[]
 for k in range(round(seconds/.02)):
  R=np.zeros(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3)
  phase=(phase+.02/.6)%1
  gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
  obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[qadr]-default,d.qvel[vadr],last]).astype(np.float32)
  a=policy(obs.reshape(1,98));last=a.copy()
  d.ctrl[:]=(default+scale*a)[trn]
  for _ in range(4):
   mj.mj_step(m,d)
   fr=max(fr,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
  peakt=max(peakt,2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5]))));minz=min(minz,d.qpos[2])
  contact=[False,False]
  for c in d.contact[:d.ncon]:
   g=c.geom1 if c.geom2==floor else c.geom2 if c.geom1==floor else -1
   for i,ids in enumerate(footids):
    if g in ids:contact[i]=True
  for i in range(2):
   if contact_prev[i] and not contact[i] and contact[1-i]:foot_swings[i]+=1
  contact_prev=contact
  if k>=int(seconds/.04):
   R=np.zeros(9);mj.mju_quat2Mat(R,d.qpos[3:7]);v.append(np.r_[R.reshape(3,3).T@d.qvel[:3],d.qvel[5]])
  states.append({'t':float(d.time),'qpos':d.qpos.tolist(),'contact':contact})
  if d.qpos[2]<.4 or not np.all(np.isfinite(d.qpos)):break
 measured=np.mean(v,axis=0).tolist() if v else [0]*4
 result={'command':cmd.tolist(),'physicalTime':float(d.time),'achievedBodyVelocity':measured,'rootDisplacementM':(d.qpos[:3]-first).tolist(),'minHeightM':float(minz),'peakTiltRadians':float(peakt),'maxActuatorForceFraction':fr,'supportedSwingCounts':foot_swings,'fell':bool(d.qpos[2]<.4),'finalHeightM':float(d.qpos[2])}
 return result,states
if __name__=='__main__':
 out=[]
 for cmd in [[0,0,0],[.5,0,0],[1,0,0],[0,.4,0],[.3,0,.8],[-.3,0,0]]:
  res,trace=eval_cmd(cmd);out.append(res);print(json.dumps(res),flush=True)
  # Do not write traces into the checked-in artifact directory.
 print(json.dumps({'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'results':out},indent=2))
