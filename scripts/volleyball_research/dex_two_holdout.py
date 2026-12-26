from pathlib import Path
import runpy,json,math
from xml.etree import ElementTree as ET
from pathlib import Path
s=runpy.run_path(str(Path(__file__).with_name('dex_two_fade_control.py')));mj=s['mj'];np=s['np'];orig=s['m'];trial=s['trial'];root=trial.__globals__;src=ET.fromstring(Path('reports/volleyball/receive-set/articulated-court.xml').read_text());contacts=src.find('contact')
for i in range(orig.ngeom):
 hand=orig.geom(i).name
 if '_hand_' in hand or 'articulated_palm' in hand:ET.SubElement(contacts,'pair',geom1=hand,geom2='volleyball',condim='3',solref='-35000 -22',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
root['m']=mj.MjModel.from_xml_string(ET.tostring(src,encoding='unicode'));rng=np.random.default_rng(83517);nom=np.array([.03,0.,.3,-.3]);contexts=[nom]+[nom+rng.uniform(-1,1,4)*[.012,.012,.015,.06] for _ in range(16)]
def allowed(n):return '_hand_' in n or 'articulated_palm' in n
def gate(r):
 if len(r['episodes'])<2 or len(r['flights'])<2 or not r['recovered'] or r['initialOverlap']:return False
 e,f=r['episodes'][:2],r['flights'][:2]
 return bool(all(allowed(g) for ep in e for g in ep['geoms']) and f[0]['first']==e[0]['last']+1 and f[0]['last']==e[1]['first']-1 and f[0]['last']-f[0]['first']>=20 and f[1]['first']==e[1]['last']+1 and f[1]['last']-f[1]['first']>=20 and f[0]['vzStart']>1.2 and f[1]['vzStart']>.7 and f[0]['maxZ']-e[0]['pos'][2]>.07 and f[1]['maxZ']-e[1]['pos'][2]>.025 and all(abs(x['accel']+9.81)<.02 for x in f) and all(allowed(k) or st>f[1]['last'] for k,st in r['contacts'].items()))
def strict(r):
 floor=r["contacts"].get("floor")
 return bool(floor is not None and gate(r) and all(allowed(k) or k=="floor" or st>floor for k,st in r["contacts"].items()))
for i,x in enumerate(contexts):
 a=trial(*x,-.4,-.6,.06,.12,-.25,0.,.35,.2,-.8,1.,.12,.45,True);b=trial(*x,-.4,-.6,.06,.12,-.25,0.,.35,.2,-.8,1.,.12,.45,False);print(json.dumps(dict(index=i,activeGate=gate(a),fixedGate=gate(b),strictActiveGate=strict(a),strictFixedGate=strict(b),active=a,fixed=b)),flush=True)
