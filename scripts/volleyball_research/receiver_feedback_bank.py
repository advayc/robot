"""Live physically measured ball/palm relative feedback on frozen B-only source curriculum."""
import argparse,hashlib,json,runpy,math
from pathlib import Path
import numpy as np,mujoco as mj
from training.volleyball_residual.receiver_curriculum import receiver_model,run,PROFILES,score
from training.volleyball_residual.teammate import make_pair,prepare
from training.volleyball_residual.teacher import Teacher

PROFILES_FB=(None,(.6,0.,.04,.20),(1.2,0.,.04,.25),(.6,.5,.04,.20),(1.2,.5,.04,.25),(1.2,.5,0.,.25),(1.6,0.,0.,.30))

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path,default=Path('reports/volleyball/receiver-curriculum/actual-a-release-states.json'));args=p.parse_args();args.out.mkdir(parents=True,exist_ok=True);src=json.loads(args.baseline.read_text());s=runpy.run_path(str(Path(__file__).with_name('teammate_receiver_capture.py')));t,pdir=s['t'],s['p'];xml,f=receiver_model(pdir,src);m=mj.MjModel.from_xml_string(xml);px,pf=make_pair(pdir,.65,x_offset=1.,yaw_b=math.pi);pm=mj.MjModel.from_xml_string(px);prep=prepare(pm,t,pf,.2,.2,'right');assert prep[0]['valid'];cal=[x for x in src['states'] if x['split']=='calibration' and x['index']>0][:12];rows=[];profile=PROFILES[4]
 for x in cal:
  row=[run(m,t,f,x,profile,True,fb) for fb in PROFILES_FB];rows.append(row);print('CAL',x['index'],[(r['strongGate'],r['weakGate'],r['recovered']) for r in row],flush=True)
 scores=[sum(score(r[i]) for r in rows) for i in range(len(PROFILES_FB))];i=int(np.argmax(scores[1:]))+1;print('SELECT',i,scores,flush=True);held=[];rng=np.random.default_rng(91171);nom=np.array([.03,0.,.3,-.3]);execute=s['execute']
 for n in range(24):
  x=nom+rng.uniform(-1,1,4)*[.025,.020,.025,.10];state=execute(pm,pf,prep,x,(-.3,-.4,0.,0.,.12,.12),.25,.08,.2,1.5,1.,1.,0.,True);state.update(seed=91171,index=n+1,split='feedback-heldout');valid=state.get('actualSourcePairHealthy');base=run(m,t,f,state,profile) if valid else None;active=run(m,t,f,state,profile,True,PROFILES_FB[i]) if valid else None;held.append(dict(state=state,base=base,active=active));print('HELD',n+1,[(r and r['strongGate'],r and r['weakGate'],r and r['recovered']) for r in (base,active)],flush=True)
 results={k:dict(sourceHealthy=sum(x['state'].get('actualSourcePairHealthy',False) for x in held),strong=sum(bool(x[k] and x[k]['strongGate']) for x in held),weak=sum(bool(x[k] and x[k]['weakGate']) for x in held),recovered=sum(bool(x[k] and x[k]['recovered']) for x in held)) for k in ('base','active')};r=dict(schemaVersion=1,kind='isolated-receiver-live-palm-feedback',scope='Actual pair source release state; B-only physical subskill, same gates and model, not full-pair qualification.',sourceStatesSha256=hashlib.sha256(args.baseline.read_bytes()).hexdigest(),pairModelSha256=src['pairModelSha256'],receiverModelSha256=hashlib.sha256(xml.encode()).hexdigest(),selected=i,profiles=PROFILES_FB,baseProfile=profile,scores=scores,calibration=rows,heldout=held,results=results);(args.out/'evaluation.json').write_text(json.dumps(r,indent=2,allow_nan=False)+'\n');print('RESULT',results,flush=True)
if __name__=='__main__':main()
