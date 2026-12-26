from pathlib import Path
import os
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_pose_sequential.py')));m=s['m'];np=s['np']
for sp,roll,el,wristroll,wrist,cap in itertools.product((-.3,-.6),(.18,.35),(.3,),(-1.4,-.8,.8,1.4),(-.5,.5),(2.,)):
 r,d,c=s['prepare'](sp,roll,0.,el,wrist=wrist,wristroll=wristroll,cap=cap)
 r['normals']=[d.xmat[m.body(side+'_wrist_yaw_link').id].reshape(3,3)[:,1].tolist() for side in ('left','right')];print(json.dumps(r),flush=True)
