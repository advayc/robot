"""Sealed native holdout for actual benign soccer foot-only ground pass/dribble."""
from probe_ground_ball import *
import argparse
P=ROOT/'reports';P.mkdir(exist_ok=True)
def pass_gate(r):
 b=r['ballDisplacement']
 return bool(r['passGroundLane'] and 1.2<=b[0]<=2.9 and abs(b[1])<=.35)
def calibration():
 # Characterize only this compliant material proxy, not certified turf.
 case_reset({'x':3.,'y':0.})
 d.qpos[qball:qball+3]=[3,0,1.5]
 mj.mj_forward(m,d)
 heights=[];first=None;peak_after=R;ratio=0.;vz0=None
 for i in range(600):
  pre=float(d.qvel[vball+2]);mj.mj_step(m,d)
  _,_,_,ground=contacts()
  if ground and first is None:first=i;vz0=pre
  if first is not None:peak_after=max(peak_after,float(d.qpos[qball+2]));ratio=max(ratio,float(d.qvel[vball+2])/max(1e-8,abs(vz0)))
  if first is not None and d.qvel[vball+2]<0 and peak_after>R+.02:break
 # Independent rolling test, ball alone from explicitly stated setup.
 case_reset({'x':3.,'y':0.});d.qvel[vball:vball+6]=[1,0,0,0,1/R,0];mj.mj_forward(m,d)
 maxheight=R;groundticks=0;stop=None
 for i in range(1200):
  mj.mj_step(m,d);_,_,_,g=contacts();groundticks+=g;maxheight=max(maxheight,float(d.qpos[qball+2]))
  if np.linalg.norm(d.qvel[vball:vball+2])<.02:
   stop=(i+1)*DT;break
 return {'dropCenterHeightM':1.5,'firstContactTick':first,'reboundPeakCenterM':peak_after,'effectivePeakVerticalVelocityRatio':ratio,'rollingStartSpeedMps':1.,'rollingStopTimeS':stop,'rollingDistanceM':float(d.qpos[qball]-3),'rollingPeakCenterHeightM':maxheight,'rollingGroundContactTicks':groundticks}
def main():
 # Independent seed after both functional candidates are locked. Do not tune on these.
 nominal={'x':.46,'y':.11}
 rng=np.random.default_rng(892331)
 held=[dict(x=float(.46+dx),y=float(.11+dy),yaw=float(a),knee=float(k)) for dx,dy,a,k in rng.uniform(-1,1,(16,4))*[.012,.012,.003,.0005]]
 results=[]
 for i,case in enumerate([nominal,*held]):
  neutral,_=run(case,'neutral',.5,2.6,5)
  ground,gt=run(case,'forward',.5,2.6,5)
  dribble,dt=run(case,'dribble',.4,5.2,7)
  ground['passReceivingLane']=pass_gate(ground)
  results.append({'case':i,'neutral':neutral,'groundPass':ground,'closeDribble':dribble})
  print(i,'neutral foot',neutral['ballFootTicks'],'pass',ground['passReceivingLane'],'dribble',dribble['passCloseDribble'],'episodes',len(dribble['episodes']),'ball',np.round(dribble['ballDisplacement'],3),'other',dribble['otherContacts'],flush=True)
  if i==0:(OUT/'nominal-narrow-traces.json').write_text(json.dumps({'groundPass':gt,'closeDribble':dt}))
 # Replay an independently parked ball, exact G1 ordinary movement parity.
 case_reset({'x':3.,'y':3.})
 _,base=teacher.eval_cmd([.5,0,0],5)
 last=np.zeros(29,np.float32);phase=0.;diff=0.
 for k,sample in enumerate(base):
  cmd=np.array([.5,0,0],np.float32);rm=np.zeros(9);mj.mju_quat2Mat(rm,d.qpos[3:7]);rm=rm.reshape(3,3);phase=(phase+.02/.6)%1
  gp=[np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
  obs=np.concatenate([d.qvel[3:6],rm.T@np.array([0,0,-1.]),cmd,gp,d.qpos[qadr]-teacher.default,d.qvel[vadr],last]).astype(np.float32)
  last=teacher.policy(obs.reshape(1,98));d.ctrl[:]=(teacher.default+teacher.scale*last)[trn]
  for _ in range(4):mj.mj_step(m,d)
  diff=max(diff,float(np.max(np.abs(d.qpos[:36]-sample['qpos']))))
 report={'sourcePhysicsSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'actorSha256':teacher.cfg['onnxSha256'],
  'ballRadiusM':R,'ballMassKg':M,'contextSeed':892331,'offsetBounds':[.012,.012,.003,.0005],'scope':'Official actor voluntary short measured ground passage and ball-relative learned locomotion; no trained soccer policy, no hardware, no hands, no opponent.',
  'calibration':calibration(),'parkedBallOriginalActorQposMaxDelta':diff,'nominal':results[0],'heldOut':results[1:],
  'heldoutGroundPassCount':sum(x['groundPass']['passReceivingLane'] for x in results[1:]),'heldoutDribbleCount':sum(x['closeDribble']['passCloseDribble'] for x in results[1:])}
 (OUT/'holdout.json').write_text(json.dumps(report,indent=2));(OUT/'soccer-ground.xml').write_text(xml)
 print('HOLDOUT',report['heldoutGroundPassCount'],report['heldoutDribbleCount'],len(held),'parked parity',diff,'calibration',report['calibration'],flush=True)
if __name__=='__main__':main()
