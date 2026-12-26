"""Native feasibility pilot for the future independent dynamic shadow protocol.
No vision model is imported here. Real G1 dynamics consume only a fixed manual
simulation command script; the separate paint-layer camera follows actual qpos.
The evaluator runs afterward on recorded RGB, cannot step or actuate the world.
"""
from pathlib import Path
import base64,gzip,hashlib,importlib.util,json,sys
import numpy as np,mujoco as mj
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'.cache/visual-grounding-shadow';OUT.mkdir(parents=True,exist_ok=True)
sys.path.insert(0,str(ROOT/'scripts'))
import validate_g1_official_velocity as g
spec=importlib.util.spec_from_file_location('native_rgb_v2',ROOT/'scripts/visual-grounder-v2/render_bank.py');vr=importlib.util.module_from_spec(spec);spec.loader.exec_module(vr)
N=128;SPAN=2.1;DT=.02;TICKS=400;COLORS=['red','green','blue']
SEEDS=list(range(93101,93109));CHALLENGES=['clean','dim','gradual-partial','full-cover-reappearance','close-duplicate-partial','square-crossing','clipping-turn','metadata-faults']
PALETTE=np.asarray([[255,51,68],[40,201,112],[51,102,255]],float)/255
# Predeclared input trajectory, entirely independent from RGB observations.
def manual_command(episode,t):
 if t<.8 or t>=5.5:return [0.,0.,0.]
 if episode==6 and t>=2.2:return [.3,0.,.8]
 if t<3.4:return [.5,0.,0.]
 if episode in (1,3,5):return [0.,.4,0.]
 if episode in (2,4,7):return [.3,0.,.8]
 return [0.,0.,0.]
def initial_scene(m,rng,episode):
 m.geom_pos[:,:2]=[10,10];m.geom_rgba[:]=[.5,.5,.5,1];m.geom_quat[:]=[1,0,0,0]
 target=[]
 positions=np.array([[1.42,0.],[.7,1.24],[.55,-1.18]])+rng.uniform(-.07,.07,(3,2))
 if episode==6:positions[0]=[1.91,.07]
 for c in range(3):
  ids=[2*c]
  if episode==4 and c==0:ids.append(1)
  for j,gid in enumerate(ids):
   xy=positions[c].copy()+([.16,.23] if j else [0,0]);r=.14*rng.uniform(.96,1.04)
   m.geom_pos[gid]=[*xy,.004];m.geom_size[gid]=[r,.002,0]
   brightness=rng.uniform(.62,.92) if episode!=1 else rng.uniform(.29,.48)
   m.geom_rgba[gid]=[*np.clip(PALETTE[c]*brightness,0,1),1]
   target.append((gid,c,xy,r))
 if episode==5 or episode==7:
  m.geom_size[6]=[.12,.12,.002];m.geom_rgba[6]=[*(PALETTE[0]*.73),1];a=.43;m.geom_quat[6]=[np.cos(a/2),0,0,np.sin(a/2)]
 if episode in (2,3,4,7):m.geom_rgba[11]=[.55,.59,.62,1]
 return target,positions

def scene_tick(m,d,renderer,episode,t,pose,target,positions):
 x,y,yaw=pose[:3];origin=np.array([x,y]);rot=np.array([[np.cos(yaw),-np.sin(yaw)],[np.sin(yaw),np.cos(yaw)]])
 m.cam_pos[0]=[x,y,8];a=yaw-np.pi/2;m.cam_quat[0]=[np.cos(a/2),0,0,np.sin(a/2)]
 # Visible scene challenges follow fixed time curves, never a detector or
 # control recommendation. Distinct camera translation/heading is real qpos.
 red=positions[0];m.geom_pos[11,:2]=[10,10]
 if episode==2:
  if 1.4<=t<=5.3:
   offset=.27*(1-np.clip((t-1.4)/2.1,0,1))+.055
   m.geom_pos[11]=[*(red+np.array([0.,offset])),.015];m.geom_size[11]=[.19,.09,.002]
   a=.36;m.geom_quat[11]=[np.cos(a/2),0,0,np.sin(a/2)]
 if episode==3 and 2.4<=t<=4.6:
  m.geom_pos[11]=[*red,.015];m.geom_size[11]=[.19,.19,.002]
 if episode==4 and 1.8<=t<=5.2:
  dup=target[1][2];m.geom_pos[11]=[*(dup+[.055,.045]),.015];m.geom_size[11]=[.085,.19,.002]
 if episode==5:
  m.geom_pos[6]=[red[0]+.11,red[1]-.55+.20*t,.008]
 if episode==7:
  m.geom_pos[6]=[red[0]+.3,red[1]-.6,.008]
  if 2.4<=t<=3.6:m.geom_pos[11]=[*(red+[.02,.07]),.015];m.geom_size[11]=[.1,.19,.002]
 m.vis.headlight.ambient[:]=[.66,.69,.63] if episode!=1 else [.49,.52,.46]
 m.vis.headlight.diffuse[:]=[.27,.25,.31] if episode!=1 else [.18,.19,.22]
 mj.mj_forward(m,d);renderer.disable_segmentation_rendering();renderer.update_scene(d,camera='sensor');rgb=renderer.render().copy()[::-1].copy()
 renderer.enable_segmentation_rendering();renderer.update_scene(d,camera='sensor');seg=renderer.render().copy()[::-1,:,0].copy()
 labels=[]
 for gid,c,xy,r in target:
  px=np.argwhere(seg==gid)
  if not len(px):continue
  expected=np.pi*(r*N/(2*SPAN))**2;ratio=len(px)/expected;edge=bool(np.any((px==0)|(px==N-1)))
  labels.append({'color':COLORS[c],'id':gid,'full':bool(ratio>=.79 and not edge),'visibleFraction':float(ratio),'edge':edge,'trueCenterWorldLocal':(rot.T@(xy-origin)).tolist()})
 truth={}
 for color in COLORS:
  q=[a for a in labels if a['color']==color];truth[color]='absent' if not q else 'visible' if len(q)==1 and q[0]['full'] else 'uncertain'
 return rgb,labels,truth

def fault_meta(episode,k,t):
 # These are fault-injected shadow delivery metadata, never the physical
 # solver state or pixel bank. Capture raw frame and fresh truth regardless.
 seq=k+1;capture=t;fault='none'
 if episode==7:
  if 2.0<=t<2.2:seq=100;capture=t-.16;fault='stale-duplicated-sequence'
  elif 3.0<=t<3.16:fault='invalid-frame-shape'
  elif 4.0<=t<4.16:fault='context-loss'
  elif 5.0<=t<5.20:fault='unsupported-language'
  elif 6.0<=t<6.16:fault='hidden-tab-pause'
 return {'sequence':seq,'captureTime':capture,'deliveryTime':t,'fault':fault}

def run(episode,seed):
 rng=np.random.default_rng(seed);m,d=g.m,g.d;mj.mj_resetDataKeyframe(m,d,0);last=np.zeros(29,np.float32);phase=0.;start=d.qpos[:3].copy()
 cam,xml=vr.make();cd=mj.MjData(cam);renderer=mj.Renderer(cam,width=N,height=N)
 target,positions=initial_scene(cam,rng,episode);rows=[];qpos=[];qvel=[];controls=[];maxforce=0.;maxTilt=0.;minz=2.;swings=[0,0];prior=[False,False];rgb_hash=hashlib.sha256()
 try:
  for k in range(TICKS):
   t0=float(d.time);cmd=np.array(manual_command(episode,k*DT),np.float32);R=np.zeros(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3);phase=(phase+DT/.6)%1;gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
   obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[g.qadr]-g.default,d.qvel[g.vadr],last]).astype(np.float32)
   a=g.policy(obs.reshape(1,98));last=a.copy();d.ctrl[:]=(g.default+g.scale*a)[g.trn]
   for _ in range(4):
    mj.mj_step(m,d);maxforce=max(maxforce,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
   t=float(d.time);assert abs(t-t0-DT)<1e-9;assert np.all(np.isfinite(d.qpos));maxTilt=max(maxTilt,2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5]))));minz=min(minz,d.qpos[2])
   contact=[False,False]
   for c in d.contact[:d.ncon]:
    gi=c.geom1 if c.geom2==g.floor else c.geom2 if c.geom1==g.floor else -1
    for i,ids in enumerate(g.footids):
     if gi in ids:contact[i]=True
   for i in range(2):
    if prior[i] and not contact[i] and contact[1-i]:swings[i]+=1
   prior=contact
   w,x,y,z=d.qpos[3:7];yaw=float(np.arctan2(2*(w*z+x*y),1-2*(y*y+z*z)));pose=[float(d.qpos[0]),float(d.qpos[1]),yaw,float(np.linalg.norm(d.qvel[:2]))]
   rgb,labels,truth=scene_tick(cam,cd,renderer,episode,t,pose,target,positions);raw=rgb.tobytes();rgb_hash.update(raw)
   qpos.append(d.qpos.copy());qvel.append(d.qvel.copy());controls.append(d.ctrl.copy())
   rows.append({'tick':k+1,'physicalTime':t,'pose':pose,'command':cmd.tolist(),'contact':contact,'delivery':fault_meta(episode,k,t),'truth':truth,'labels':labels,'rgb':base64.b64encode(raw).decode()})
 finally:renderer.close()
 qpos=np.asarray(qpos);qvel=np.asarray(qvel);controls=np.asarray(controls);p={'challenge':CHALLENGES[episode],'seed':seed,'episode':episode,'ticks':len(rows),'rgbSha256':rgb_hash.hexdigest(),'sourceActorSha256':g.cfg['onnxSha256'],'sourcePhysicsSha256':g.cfg['modelSha256'],'controlSource':'fixed-manual-simulation-sequence','visionActuatorCalls':0,'physical':{'initialRootM':start.tolist(),'finalRootM':d.qpos[:3].tolist(),'rootDisplacementM':(d.qpos[:3]-start).tolist(),'maxForceFraction':maxforce,'peakTiltRad':float(maxTilt),'minHeightM':float(minz),'finalHorizontalSpeedMps':float(np.linalg.norm(d.qvel[:2])),'swings':swings,'finalContacts':prior,'solverTime':float(d.time)},'rows':rows}
 # Full actual solver samples are retained separately; no labels enter actor.
 np.savez_compressed(OUT/f'episode-{episode}-physics.npz',qpos=qpos,qvel=qvel,ctrl=controls)
 (OUT/f'episode-{episode}.json.gz').write_bytes(gzip.compress(json.dumps(p,separators=(',',':')).encode(),compresslevel=6,mtime=0))
 print(json.dumps({k:v for k,v in p.items() if k!='rows'}),flush=True)
 assert minz>.60 and maxTilt<.18 and maxforce<=1.000001 and np.linalg.norm(d.qvel[:2])<.10 and all(prior),'physical control pilot baseline failed'

if __name__=='__main__':
 for i,s in enumerate(SEEDS):run(i,s)
