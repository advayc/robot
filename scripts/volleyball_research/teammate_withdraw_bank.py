from pathlib import Path
import os
import runpy,json,math
s=runpy.run_path(str(Path(__file__).with_name('teammate_withdraw.py')));np=s['np'];mj=s['mj'];make_pair=s['make_pair'];prepare=s['prepare'];execute=s['execute'];t=s['t'];p=s['p'];xml,f=make_pair(p,.65,x_offset=1.,yaw_b=math.pi);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,.2,'right');assert prep[0]['valid']
def strong(r):
 if not r['cleanTeammatePass']:return False
 e,f=r['episodes'][:2],r['flights'][:2]
 return bool(f[0]['vzStart']>1.0 and f[1]['vzStart']>1.2 and math.hypot(*e[1]['vel'][:2])<.75 and f[0]['last']-f[0]['first']>=20 and f[1]['last']-f[1]['first']>=20 and f[1]['maxZ']-e[1]['pos'][2]>.05 and math.hypot(*e[0]['vel'][:2])<.65)
def score(x):
 if not strong(x):return 0.
 return 1+.15*x['flights'][1]['vzStart']-.15*math.hypot(*x['episodes'][1]['vel'][:2])
def contexts(seed,n):
 rng=np.random.default_rng(seed);nom=np.array([.03,0.,.3,-.3]);return [nom+rng.uniform(-1,1,4)*[.025,.020,.025,.10] for _ in range(n)]
profiles=[(.25,.08,.08,.25,0.),(.18,.04,0.,.18,0.),(.12,.04,0.,.15,0.),(.18,.04,0.,.18,.25),(.12,.04,0.,.15,.25),(.18,.08,0.,.18,.4)]
def go(x,p,active=True):
 fade,early,ad,bd,avoid=p;return execute(m,f,prep,x,(-.3,-.4,0.,0.,.12,.12) if active else (0.,0.,0.,0.,.12,.12),fade,early,.2,1.5,1.,1.,0.,ad,bd,avoid)
cal=[]
for i,x in enumerate(contexts(31849,6)):
 rows=[go(x,p) for p in profiles];cal.append(rows);print('CAL',json.dumps({'index':i,'rows':rows,'gates':[strong(v) for v in rows]}),flush=True)
scores=[sum(score(rows[j]) for rows in cal) for j in range(len(profiles))];best=int(np.argmax(scores));print('SELECT',json.dumps({'best':best,'profile':profiles[best],'scores':scores}),flush=True)
for i,x in enumerate(contexts(71403,16)):
 a=go(x,profiles[best]);b=go(x,profiles[0]);c=go(x,profiles[best],False);print('HELD',json.dumps({'index':i,'selected':a,'static':b,'fixedB':c,'selectedGate':strong(a),'staticGate':strong(b),'fixedBGate':strong(c)}),flush=True)
