from pathlib import Path
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_flat_pose.py')))
for sp,roll,wr,wp in itertools.product((-1.5,-1.6,-1.7),(.2,), (1.2,1.3,1.4),(-.2,0.,.2)):
 r,d,c=s['prepare'](sp,roll,.4,5.,False,False,True,wr,wp);print(json.dumps(r),flush=True)
