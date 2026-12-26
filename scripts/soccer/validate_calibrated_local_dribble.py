"""Fresh sealed soccer holdout for the independently calibrated turf proxy.
True-foot short ground pass and measured-ball close dribble. No replay, no ball
position writes after initial setup, no hands or other robot body contact.
"""
from probe_calibrated_ground_ball import *
def main():
 nominal={'x':.46,'y':.11}
 rng=np.random.default_rng(281742)
 held=[dict(x=float(.46+dx),y=float(.11+dy),yaw=float(a),knee=float(k)) for dx,dy,a,k in rng.uniform(-1,1,(16,4))*[.012,.012,.003,.0005]]
 results=[]
 for i,case in enumerate([nominal,*held]):
  neutral,_=run(case,'neutral',.5,2.6,5)
  ground,gt=run(case,'short-pass',.5,2.6,5)
  dribble,dt=run(case,'local-dribble',.30,5.2,7)
  results.append({'case':i,'neutral':neutral,'groundPass':ground,'closeDribble':dribble})
  print(i,'neutral foot',neutral['ballFootTicks'],'pass',ground['passShortGround'],'dribble',dribble['passCloseDribble'],'episodes',len(dribble['episodes']),'ball',np.round(dribble['ballDisplacement'],3),'other',dribble['otherContacts'],'ground',dribble['ballGroundTicks'],flush=True)
  if i==0:(OUT/'local-nominal-traces.json').write_text(json.dumps({'groundPass':gt,'closeDribble':dt}))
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
 calibration=json.loads((OUT/'calibration.json').read_text())
 assert calibration['modelSha256']==hashlib.sha256(xml.encode()).hexdigest()
 report={'sourcePhysicsSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'actorSha256':teacher.cfg['onnxSha256'],
 'scope':'Calibrated regulation-size/mass thin-shell soccer-surface proxy. Short pass stops gait after actual foot-contact episode, close dribble uses slow body-local ball-relative gait with bounded heading and lateral centering; no trained soccer policy or hardware.',
 'ballRadiusM':R,'ballMassKg':M,'seed':281742,'offsetBounds':[.012,.012,.003,.0005],
 'predeclaredGrounding':'At least 20% actual floor contacts AND >=93% near-surface for pass / >=97% close dribble, max 6cm/3.5cm rise. Independent 1m ideal ramp-equivalent roll of this contact proxy only has 22% solver floor-contact ticks, peak ~7mm above ground; require actual floor contacts, not continuous contact flags.',
 'calibration':calibration,'parkedBallOriginalActorQposMaxDelta':diff,'nominal':results[0],'heldOut':results[1:],
 'heldoutGroundPassCount':sum(x['groundPass']['passShortGround'] for x in results[1:]),'heldoutDribbleCount':sum(x['closeDribble']['passCloseDribble'] for x in results[1:])}
 (OUT/'local-holdout.json').write_text(json.dumps(report,indent=2));(OUT/'soccer-calibrated-ground.xml').write_text(xml)
 print('HOLDOUT',report['heldoutGroundPassCount'],report['heldoutDribbleCount'],len(held),'parked parity',diff,flush=True)
if __name__=='__main__':main()
