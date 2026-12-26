from pathlib import Path
import runpy,json,math,itertools
from xml.etree import ElementTree as ET
from pathlib import Path
s=runpy.run_path(str(Path(__file__).with_name('dex_adaptive.py')));mj=s['mj'];np=s['np'];orig=s['m'];trial=s['trial'];root=trial.__globals__;src=ET.fromstring(Path('reports/volleyball/receive-set/articulated-court.xml').read_text());contacts=src.find('contact')
for i in range(orig.ngeom):
 hand=orig.geom(i).name
 if '_hand_' in hand or 'articulated_palm' in hand:ET.SubElement(contacts,'pair',geom1=hand,geom2='volleyball',condim='3',solref='-35000 -22',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
root['m']=mj.MjModel.from_xml_string(ET.tostring(src,encoding='unicode'))
def allowed(n):return '_hand_' in n or 'articulated_palm' in n
def gate(r):
 if len(r['episodes'])<2 or len(r['flights'])<2 or not r['recovered'] or r['initialOverlap']:return False
 e,f=r['episodes'][:2],r['flights'][:2];floor=r['contacts'].get('floor')
 return bool(floor and all(allowed(g) for ep in e for g in ep['geoms']) and f[0]['first']==e[0]['last']+1 and f[0]['last']==e[1]['first']-1 and f[0]['last']-f[0]['first']>=20 and f[1]['first']==e[1]['last']+1 and f[1]['last']-f[1]['first']>=20 and f[0]['vzStart']>1.2 and f[1]['vzStart']>.7 and f[0]['maxZ']-e[0]['pos'][2]>.07 and f[1]['maxZ']-e[1]['pos'][2]>.025 and all(abs(x['accel']+9.81)<.02 for x in f) and all(allowed(k) or k=='floor' or st>floor for k,st in r['contacts'].items()))
def score(r):
 if not gate(r):return 0.
 return 1.0-.15*math.hypot(*r['episodes'][1]['vel'][:2])
def make(seed,n):
 rng=np.random.default_rng(seed);nom=np.array([.03,0.,.3,-.3]);return [nom+rng.uniform(-1,1,4)*[.012,.012,.015,.06] for _ in range(n)]
profiles=[(0.,0.,0.,0.,0.),(.2,.15,0.,0.,0.),(.2,.15,2.,3.,1.),(.2,.15,-2.,3.,1.),(.2,.15,2.,-3.,1.),(.2,.15,0.,3.,1.),(.0,.0,2.,3.,1.)]
def go(x,p,enabled=True):return trial(*x,-.4,-.6,.06,.12,-.25,0.,.35,.2,-.8,1.,.12,.45,enabled,*p)
cal=[]
for i,x in enumerate(make(99871,9)):
 rows=[go(x,p) for p in profiles];cal.append(rows);print('CAL',json.dumps({'index':i,'rows':rows,'gates':[gate(v) for v in rows]}),flush=True)
scores=[sum(score(rows[j]) for rows in cal) for j in range(len(profiles))];best=int(np.argmax(scores));print('SELECT',json.dumps({'best':best,'profile':profiles[best],'scores':scores}),flush=True)
for i,x in enumerate(make(35719,16)):
 a=go(x,profiles[best]);b=go(x,profiles[0]);c=go(x,profiles[0],False);print('HELD',json.dumps({'index':i,'selected':a,'staticSecond':b,'noSecond':c,'selectedGate':gate(a),'staticSecondGate':gate(b),'noSecondGate':gate(c)}),flush=True)
