from pathlib import Path
import runpy,json,itertools
from xml.etree import ElementTree as ET
from pathlib import Path
s=runpy.run_path(str(Path(__file__).with_name('dex_flat_contact.py')));mj=s['mj'];np=s['np'];orig=s['m'];trial=s['trial'];root=trial.__globals__;xml=Path('reports/volleyball/receive-set/articulated-court.xml').read_text();hands=[orig.geom(i).name for i in range(orig.ngeom) if '_hand_' in orig.geom(i).name or 'articulated_palm' in orig.geom(i).name]
src=ET.fromstring(xml);contacts=src.find('contact')
for hand in hands:ET.SubElement(contacts,'pair',geom1=hand,geom2='volleyball',condim='3',solref='-35000 -22',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
mod=mj.MjModel.from_xml_string(ET.tostring(src,encoding='unicode'));root['m']=mod
rng=np.random.default_rng(73731);nom=np.array([.015,0.,.3,-.3]);contexts=[nom]+[nom+rng.uniform(-1,1,4)*[.018,.018,.018,.08] for _ in range(16)]
def gate(r):
 e=r['episodes'][0] if r['episodes'] else None;f=r['flights'][0] if r['flights'] else None
 if not e or not f:return False
 return bool(not r['initialOverlap'] and r['recovered'] and f['first']==e['last']+1 and f['last']-f['first']>=20 and f['vzStart']>.5 and f['maxZ']-e['pos'][2]>.01 and abs(f['accel']+9.81)<.02 and all('_hand_' in k or 'articulated_palm' in k or st>f['last'] for k,st in r['contacts'].items()))
for i,x in enumerate(contexts):
 a=trial(*x,-.3,-.4,.06,.12,0.,0.);b=trial(*x,0.,0.,.08,.2,0.,0.);print(json.dumps(dict(index=i,activeGate=gate(a),fixedGate=gate(b),active=a,fixed=b)),flush=True)
