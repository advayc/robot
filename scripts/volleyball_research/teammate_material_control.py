from pathlib import Path
import os
import runpy,json
s=runpy.run_path(str(Path(__file__).with_name('teammate_safe.py')));mj=s['mj'];make_pair=s['make_pair'];prepare=s['prepare'];execute=s['execute'];t=s['t'];p=s['p'];xml,f=make_pair(p,.55,experimental_material=False,x_offset=.15);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,.2);assert prep[0]['valid']
for second in ((-.4,-.6,-.25,-.2,.12,.12),(0.,0.,0.,0.,.12,.12)):
 r=execute(m,f,prep,(.03,0.,.3,-.3),second,.25,.08,.2);print(json.dumps(r),flush=True)
