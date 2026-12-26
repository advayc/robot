from pathlib import Path
import os
import json,itertools
from pathlib import Path
import mujoco as mj
from training.volleyball_residual.teammate import make_pair,prepare
from training.volleyball_residual.teacher import Teacher
p=Path(os.environ.get('ROBOT_G1_POLICY_DIR','public/policies/unitree-g1'));t=Teacher(p)
for sep,xoff,roll in itertools.product((.55,.6,.65),(.1,.15,.2),(.2,.25,.3)):
 x,f=make_pair(p,sep,x_offset=xoff);m=mj.MjModel.from_xml_string(x);r,*_=prepare(m,t,f,.2,roll);r.update(resetSeparationM=sep,xOffsetM=xoff,secondArmRoll=roll);print(json.dumps(r),flush=True)
