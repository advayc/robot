"""Simulation-only benign soccer foot-to-free-ball ground interaction.
No targeting people, no hardware, no external forces, attachments, ball
respawns or post-reset ball/root position writes. Official G1 actor unchanged.
"""
from pathlib import Path
import numpy as np,mujoco as mj,json,hashlib,sys,xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'scripts'))
from soccer.ground_ball import GroundBall, SOURCE, R, M, DT, teacher, OFFSET_BOUNDS, holdout_cases

OUT=ROOT/'.cache/soccer';OUT.mkdir(exist_ok=True,parents=True)
probe = GroundBall(calibrated=False)
# The native validators import these bindings and step this same model directly.
xml, m, d = probe.xml, probe.m, probe.d
ball, floor, feet = probe.ball, probe.floor, probe.feet
qball, vball = probe.qball, probe.vball
names, qadr, vadr, trn = teacher.policy_names, probe.qadr, probe.vadr, probe.trn
build, case_reset, contacts, run = probe.build, probe.case_reset, probe.contacts, probe.run

if __name__=='__main__':
 import argparse
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--mode',choices=['initial','refined'],default='refined')
 opts=parser.parse_args()
 if opts.mode=='initial':
  rows=[]
  for x in (.30,.38,.46):
   for y in (.055,.11,.165,-.055,-.11,-.165):
    for mode in ('forward','follow'):
     result,_=run({'x':x,'y':y},mode)
     rows.append(result);print(x,y,mode,result['passGroundTap'],result['passDribble'],flush=True)
  (OUT/'strict-initial-reproduced.json').write_text(json.dumps({'sourceModelSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'radius':R,'mass':M,'cases':rows},indent=2))
  sys.exit(0)
 rows=[]
 for x,y in [(0.46,.11),(0.44,.10),(.48,.12),(.38,.11),(.46,.15),(.40,.08)]:
  for mode,speed,end,duration in [('forward',.5,2.6,5.),('dribble',.40,5.2,7.),('dribble',.50,5.2,7.)]:
   result,trace=run({'x':x,'y':y},mode,speed,end,duration)
   rows.append(result)
   print(x,y,mode,speed,'lane',result['passGroundLane'],'close',result['passCloseDribble'],'episodes',len(result['episodes']),'ball',np.round(result['ballDisplacement'],3),'root',np.round(result['rootDisplacement'],3),'maxdist',round(result['postTouchMaxBallDistance'],3),'height',round(result['ballPeakHeight'],3),'other',result['otherContacts'],flush=True)
   if result['passCloseDribble']:(OUT/f'close-{x}-{y}-{speed}.json').write_text(json.dumps({'result':result,'trace':trace}))
 (OUT/'refined-development.json').write_text(json.dumps({'sourceModelSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'radius':R,'mass':M,'cases':rows},indent=2))
 print('PASS REFINED',sum(r['passGroundLane'] for r in rows),sum(r['passCloseDribble'] for r in rows),len(rows))
