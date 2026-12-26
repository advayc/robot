"""Fit only early measured source calibration; validate physical B preposition independently."""
import argparse, hashlib, json, math, runpy
from pathlib import Path
import mujoco as mj,numpy as np
from training.volleyball_residual.receiver_curriculum import receiver_model,run,PROFILES,score
from training.volleyball_residual.teammate import make_pair,prepare


def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path,default=Path('reports/volleyball/receiver-curriculum/actual-a-release-states.json'));a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
 s=runpy.run_path(str(Path(__file__).with_name('teammate_receiver_capture.py')));execute=s['execute'];t=s['t'];pdir=s['p'];xml,f=make_pair(pdir,.65,x_offset=1.,yaw_b=math.pi);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,.2,'right');assert prep[0]['valid'];source=json.loads(a.baseline.read_text());assert hashlib.sha256(xml.encode()).hexdigest()==source['pairModelSha256'];rmxml,rf=receiver_model(pdir,source);rm=mj.MjModel.from_xml_string(rmxml)
 def capture(x,seed,index,split,predictor=None,gain=0.):
  r=execute(m,f,prep,x,(-.3,-.4,0.,0.,.12,.12),.25,.08,.2,1.5,1.,1.,0.,True,predictor,gain);r.update(seed=seed,index=index,split=split);return r
 old=source['states'];observed=[]
 for state in old:
  x=capture(state['context'],state['seed'],state['index'],state['split']);assert x['actualSourcePairHealthy'];assert all(x[k]==state[k] for k in ('sourceReleaseStep','sourceFirstContact','sourceAContacts','ballQpos','ballQvel','receiverQpos','receiverQvel','receiverCtrl','receiverPrior','receiverPhase','receiverTarget','predictedInterceptB'));observed.append(x)
 print('EXACT_SOURCE_RECAPTURE',len(observed),flush=True)
 def features(x):return [*x['observedAlignmentM'],x['observedVerticalMps']]
 cal=[x for x in observed if x['split']=='calibration' and x['index']>0];test=[x for x in observed if x['split']=='heldout' and x['index']>0];X=np.array([features(x) for x in cal]);Y=np.array([x['predictedInterceptB'] for x in cal]);mu=X.mean(0);sd=X.std(0);X1=np.c_[np.ones(len(X)),(X-mu)/sd];pen=np.eye(5)*.01;pen[0,0]=0;coef=np.linalg.solve(X1.T@X1+pen,X1.T@Y);predictor=dict(mean=mu.tolist(),scale=sd.tolist(),coefficients=coef.tolist(),fixedInterceptM=Y.mean(0).tolist(),sourceCalibrationSeed=35731,sourceHeldoutSeed=49037)
 def prediction(x):return np.r_[1.,(np.array(features(x))-mu)/sd]@coef
 pred=[dict(index=x['index'],actual=x['predictedInterceptB'],predicted=prediction(x).tolist(),errorM=float(np.linalg.norm(prediction(x)-x['predictedInterceptB'])),fixedErrorM=float(np.linalg.norm(Y.mean(0)-x['predictedInterceptB']))) for x in test];print('PRED',np.median([x['errorM'] for x in pred]),np.median([x['fixedErrorM'] for x in pred]),flush=True)
 (a.out/'observed-prediction.json').write_text(json.dumps(dict(schemaVersion=1,kind='measured-source-release-intercept-predictor',sourceSha256=hashlib.sha256(a.baseline.read_bytes()).hexdigest(),pairModelSha256=source['pairModelSha256'],exactRecaptured=50,predictor=predictor,observed=[dict(index=x['index'],seed=x['seed'],split=x['split'],features=features(x),arrivalEstimateS=x['arrivalEstimateS'],actualIntercept=x['predictedInterceptB']) for x in observed],heldout=pred),indent=2,allow_nan=False)+'\n')
 profile=PROFILES[4];gains=[0.,.75,1.5,2.];rows=[]
 def trial(x,gain,seed,index,split):
  c=capture(x,seed,index,split,predictor,gain);r=run(rm,t,rf,c,profile) if c.get('actualSourcePairHealthy') else None
  return dict(state=c,result=r)
 for x in cal[12:]:
  row=[trial(x['context'],g,x['seed'],x['index'],'preposition-calibration') for g in gains];rows.append(row);print('CAL',x['index'],[(v['state'].get('actualSourcePairHealthy'),None if v['result'] is None else (v['result']['strongGate'],v['result']['weakGate'],v['result']['recovered'])) for v in row],flush=True)
 scores=[sum(score(row[i]['result']) if row[i]['result'] else 0. for row in rows) for i in range(len(gains))];selected=int(np.argmax(scores));print('SELECT',selected,scores,flush=True)
 rng=np.random.default_rng(83621);nom=np.array([.03,0.,.3,-.3]);held=[]
 for i in range(24):
  x=nom+rng.uniform(-1,1,4)*[.025,.020,.025,.10];base=trial(x,0.,83621,i+1,'preposition-heldout');active=trial(x,gains[selected],83621,i+1,'preposition-heldout');held.append(dict(index=i+1,base=base,active=active));print('HELD',i+1,[(v['state'].get('actualSourcePairHealthy'),None if v['result'] is None else (v['result']['strongGate'],v['result']['weakGate'],v['result']['recovered'])) for v in (base,active)],flush=True)
 results={k:dict(sourceHealthy=sum(x[k]['state'].get('actualSourcePairHealthy',False) for x in held),strong=sum(bool(x[k]['result'] and x[k]['result']['strongGate']) for x in held),weak=sum(bool(x[k]['result'] and x[k]['result']['weakGate']) for x in held),recovered=sum(bool(x[k]['result'] and x[k]['result']['recovered']) for x in held)) for k in ('base','active')}
 report=dict(schemaVersion=1,kind='physical-preposition-isolated-receiver',scope='Actual pair followed by isolated B reset; B preposition only via original physical source controls; no full-pair qualification.',pairModelSha256=source['pairModelSha256'],receiverModelSha256=hashlib.sha256(rmxml.encode()).hexdigest(),sourceStatesSha256=hashlib.sha256(a.baseline.read_bytes()).hexdigest(),predictorSha256=hashlib.sha256((a.out/'observed-prediction.json').read_bytes()).hexdigest(),profile=profile,gains=gains,selected=selected,scores=scores,calibration=rows,heldout=held,results=results);(a.out/'physical-preposition.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',results,flush=True)
if __name__=='__main__':main()
