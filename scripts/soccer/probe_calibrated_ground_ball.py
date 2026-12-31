"""Simulation-only benign soccer foot-to-free-ball ground interaction.
No targeting people, no hardware, no external forces, attachments, ball
respawns or post-reset ball/root position writes. Official G1 actor unchanged.
"""
from pathlib import Path
import numpy as np,mujoco as mj,json,hashlib,sys,xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'scripts'))
from soccer.ground_ball import GroundBall, SOURCE, R, M, DT, teacher, OFFSET_BOUNDS, holdout_cases

OUT=ROOT/'.cache/soccer/calibrated';OUT.mkdir(exist_ok=True,parents=True)
probe = GroundBall(calibrated=True)
# The native validators import these bindings and step this same model directly.
xml, m, d = probe.xml, probe.m, probe.d
ball, floor, feet = probe.ball, probe.floor, probe.feet
qball, vball = probe.qball, probe.vball
names, qadr, vadr, trn = teacher.policy_names, probe.qadr, probe.vadr, probe.trn
build, case_reset, contacts, run = probe.build, probe.case_reset, probe.contacts, probe.run

if __name__=='__main__':
 rows=[]
 # Different development cases, not the original sealed seed16821 outcomes.
 contexts=[(.455,.10),(.465,.12),(.475,.10),(.45,.12),(.46,.11),(.48,.115)]
 for x,y in contexts:
  for mode,speed,end,duration in [('short-pass-feedback',.5,2.6,5.),('local-dribble',.30,5.2,7.),('local-dribble',.32,5.2,7.),('local-dribble',.34,5.2,7.)]:
   result,trace=run({'x':x,'y':y},mode,speed,end,duration)
   rows.append(result)
   print(x,y,mode,speed,'pass',result['passShortGround'],'lane',result['passGroundLane'],'close',result['passCloseDribble'],'episodes',len(result['episodes']),'ball',np.round(result['ballDisplacement'],3),'root',np.round(result['rootDisplacement'],3),'height',round(result['ballPeakHeight'],3),'other',result['otherContacts'],flush=True)
 (OUT/'feedback-development.json').write_text(json.dumps({'sourceModelSha256':teacher.cfg['modelSha256'],'modelSha256':hashlib.sha256(xml.encode()).hexdigest(),'radius':R,'mass':M,'cases':rows},indent=2))
 print('PASS FEEDBACK DEV',sum(r['passShortGround'] for r in rows),sum(r['passCloseDribble'] for r in rows),len(rows))
