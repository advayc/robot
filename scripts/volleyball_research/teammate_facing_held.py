from pathlib import Path
import os
import runpy,json,math
s=runpy.run_path(str(Path(__file__).with_name('teammate_facing_pass.py')));np=s['np'];mj=s['mj'];make_pair=s['make_pair'];prepare=s['prepare'];execute=s['execute'];t=s['t'];p=s['p'];xml,f=make_pair(p,.65,x_offset=1.,yaw_b=math.pi);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,.2,'right');assert prep[0]['valid'];rng=np.random.default_rng(41117);nom=np.array([.03,0.,.3,-.3]);contexts=[nom]+[nom+rng.uniform(-1,1,4)*[.025,.020,.025,.10] for _ in range(16)]
def strong(r):
 if not r['cleanTeammatePass']:return False
 e,f=r['episodes'][:2],r['flights'][:2]
 return bool(f[0]['vzStart']>1.0 and f[1]['vzStart']>1.2 and math.hypot(*e[1]['vel'][:2])<.75 and f[0]['last']-f[0]['first']>=20 and f[1]['last']-f[1]['first']>=20 and f[1]['maxZ']-e[1]['pos'][2]>.05 and math.hypot(*e[0]['vel'][:2])<.65)
for i,x in enumerate(contexts):
 a=execute(m,f,prep,x,(-.3,-.4,0.,0.,.12,.12),.25,.08,.2);b=execute(m,f,prep,x,(0.,0.,0.,0.,.12,.12),.25,.08,.2);print(json.dumps(dict(index=i,active=a,fixed=b,activeGate=strong(a),fixedGate=strong(b))),flush=True)
