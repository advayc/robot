"""Independent native dynamic camera margin-calibration/holdout bank.
Reuses only the pilot's capture machinery (no previous RGB/truth). Fixed new
manual compatible command trajectories and new scene seeds. No vision control.
Generate calibration only first; heldout is barred until the margin is frozen.
"""
from pathlib import Path
import argparse,json,sys
import numpy as np
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'scripts/visual-grounding-shadow'))
import render_pilot as pilot
BASE_INITIAL=pilot.initial_scene;BASE_TICK=pilot.scene_tick
PARSER=argparse.ArgumentParser(description=__doc__);PARSER.add_argument('--split',choices=['calibration','heldout'],required=True);ARGS=PARSER.parse_args();SPLIT=ARGS.split
SEEDS=list(range(94201,94209)) if SPLIT=='calibration' else list(range(94301,94309))
if SPLIT=='heldout':
 frozen=ROOT/'reports/visual-shadow-margin/frozen-margin.json';assert frozen.is_file(),'Freeze calibration before generating the independent heldout';a=json.loads(frozen.read_text());assert a['calibrationSeeds']==list(range(94201,94209)) and a['eligibleForHoldout'] and .0<a['marginM']<=.10
pilot.OUT=ROOT/'.cache/visual-shadow-margin'/SPLIT;pilot.OUT.mkdir(parents=True,exist_ok=True)
# Distinct fixed command schedules; all commands drawn from existing qualified
# official simulation command vocabulary. No data-dependent trajectory changes.
def command(episode,t):
 if SPLIT=='calibration':
  start=.68+.06*(episode%4);turn=3.10+.08*(episode%3);stop=5.34+.06*(episode%2)
 else:
  start=.94+.04*(episode%4);turn=3.36-.07*(episode%3);stop=5.48-.06*(episode%2)
 if t<start or t>=stop:return [0.,0.,0.]
 if episode==6 and t>=2.10+(0.16 if SPLIT=='heldout' else 0):return [.3,0.,.8]
 if t<turn:return [.5,0.,0.]
 if episode in (1,3,5):return [0.,.4,0.]
 if episode in (2,4,7):return [.3,0.,.8]
 return [0.,0.,0.]

def initial(m,rng,episode):
 target,pos=BASE_INITIAL(m,rng,episode)
 # Fresh variation along all approach-envelope axes, plus an intentional
 # nominal positive before injected faults (target starts within envelope).
 red=pos[0].copy()
 if episode==7:red=np.array([1.62+rng.uniform(-.035,.035),rng.uniform(-.018,.018)])
 elif episode==6:red=np.array([1.92+rng.uniform(-.025,.025),rng.uniform(-.10,.10)])
 elif episode in (0,1):red=np.array([1.40+rng.uniform(-.085,.085),rng.uniform(-.045,.045)])
 else:red+=rng.uniform(-.07,.07,2)
 delta=red-pos[0];pos[0]=red
 adjusted=[]
 for gid,c,xy,r in target:
  if c==0:xy=xy+delta;m.geom_pos[gid]=[*xy,.004]
  adjusted.append((gid,c,xy,r))
 return adjusted,pos

def scene_tick(m,d,renderer,episode,t,pose,target,pos):
 if episode==7:
  # Keep a clear positive initial scene before the first metadata fault at
  # 2.0 s; same-color square enters only afterward. No geometry-dependent
  # behavior feeds a robot command. Tiny hidden-outside-pixel raster object
  # before the fault is actual scene geometry, not a post-render mask.
  m.geom_size[6]=[.001,.001,.002] if t<2.28 else [.12,.12,.002]
 return BASE_TICK(m,d,renderer,episode,t,pose,target,pos)

pilot.manual_command=command;pilot.initial_scene=initial;pilot.scene_tick=scene_tick
if __name__=='__main__':
 for i,s in enumerate(SEEDS):pilot.run(i,s)
