from pathlib import Path
import runpy,json,math
from scripts.volleyball_research.measurements import tap_model
s=runpy.run_path(str(Path(__file__).with_name('dex_vertical_return.py')));mj=s['mj'];np=s['np'];orig=s['m'];trial=s['trial'];root=trial.__globals__
root['m'] = tap_model(orig)
rng=np.random.default_rng(39017);nom=np.array([.03,0.,.3,-.3]);contexts=[nom]+[nom+rng.uniform(-1,1,4)*[.012,.012,.015,.06] for _ in range(16)]
def gate(r):
 e=r['episodes'][0] if r['episodes'] else None;f=r['flights'][0] if r['flights'] else None
 if not e or not f:return False
 return bool(not r['initialOverlap'] and r['recovered'] and f['first']==e['last']+1 and f['last']-f['first']>=20 and f['vzStart']>1.2 and math.hypot(*e['vel'][:2])<.5 and f['maxZ']-e['pos'][2]>.07 and abs(f['accel']+9.81)<.02 and all('_hand_' in k or 'articulated_palm' in k or st>f['last'] for k,st in r['contacts'].items()))
for i,x in enumerate(contexts):
 a=trial(*x,-.4,-.6,.06,.12,-.25,0.,.35,.2);b=trial(*x,0.,0.,.08,.2,0.,0.,.35,0.);print(json.dumps(dict(index=i,activeGate=gate(a),fixedGate=gate(b),active=a,fixed=b)),flush=True)
