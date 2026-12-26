from pathlib import Path
import os
import json,itertools,math
from pathlib import Path
import mujoco as mj
from training.volleyball_residual.teammate import make_pair,prepare
from training.volleyball_residual.teacher import Teacher
p=Path(os.environ.get('ROBOT_G1_POLICY_DIR','public/policies/unitree-g1'));t=Teacher(p)
for yaw,side in ((math.pi,'right'),(math.pi/2,'right')):
 coords=(.8,.9,1.0) if yaw==math.pi else (.1,.2,.3)
 for sep,xoff,roll in itertools.product((.55,.65,.75),coords,(.2,.25)):
  xml,f=make_pair(p,sep,x_offset=xoff,yaw_b=yaw);m=mj.MjModel.from_xml_string(xml);r,*_=prepare(m,t,f,.2,roll,side);r.update(resetSeparationM=sep,xOffsetM=xoff,yawB=yaw,secondArmRoll=roll);print(json.dumps(r),flush=True)
