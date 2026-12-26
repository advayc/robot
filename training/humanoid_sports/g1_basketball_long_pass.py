"""Bounded physically motivated longer airborne transfer pilot; no tuning loop."""
from pathlib import Path
import argparse,copy,hashlib,json
import mujoco as mj
import numpy as np
from .g1_basketball_pass import PassCourt,POLICY
from .g1_basketball_regulation_shot import INIT,INIT_SHA

# Farther receiver, fixed chest push joints and opening timing. All evaluated
# from cold reset with a single ball, no change to original solver or force.
CASES=[
 ('near-reference',None,None),
 ('far-original',{'spacing':1.20},None),
 ('far-no-release',{'spacing':1.20},'no-release'),
 ('far-short-forward-push',{'spacing':1.20,'sp':-1.20,'se':1.10,'sd':.22,'openstart':.81,'openroll':.42,'opendur':.18},None),
 ('far-long-forward-push',{'spacing':1.20,'sp':-1.40,'se':1.20,'sd':.32,'openstart':.92,'openroll':.42,'opendur':.20},None),
 ('far-forward-push-higher-reach',{'spacing':1.20,'sp':-1.40,'se':1.20,'sd':.32,'openstart':.92,'openroll':.42,'opendur':.20,'rp':-1.05,'re':1.40},None),
 ('far-forward-fixed-receiver',{'spacing':1.20,'sp':-1.40,'se':1.20,'sd':.32,'openstart':.92,'openroll':.42,'opendur':.20,'rp':-1.05,'re':1.40},'fixed-ready-receiver'),
]
KEYS=['spacing','sp','se','sd','openstart','openroll','opendur','rp','re','rr','rw','cp','ce','cdur']
def evaluate():
 initial_bytes=INIT.read_bytes()
 if hashlib.sha256(initial_bytes).hexdigest()!=INIT_SHA:raise ValueError('wrong physical cradle asset')
 init=json.loads(initial_bytes)
 source_bytes=POLICY.read_bytes();source=json.loads(source_bytes);cases=[]
 for name,overrides,negative in CASES:
  contract=copy.deepcopy(source)
  contract['sourceCradle']['initial']={'robotQpos':init['initialQpos'][:36],'robotQvel':init['initialQvel'][:35],'ctrl':init['initialCtrl'],'ballQpos':init['initialQpos'][36:],'ballQvel':init['initialQvel'][35:]}
  params=contract['controller']['parameters']
  for k,v in (overrides or {}).items():params[KEYS.index(k)]=v
  court=PassCourt(contract)
  row=court.run(0,negative=negative)
  row['label']=name;row['parameters']=params
  row['qualifiesLongerPass']=bool(row['success'] and row['airborneForwardTravelM'] is not None and row['airborneForwardTravelM']>=.15)
  cases.append(row)
  print(name,'oldGate',row['success'],'longGate',row['qualifiesLongerPass'],'release',row['releaseVelocity'],'airborne forward',row['airborneForwardTravelM'],'flight',row['freeFlightS'],'hold',row['exclusiveReceiverDualHoldS'],'minHeight',row['minRootHeightsM'],'floor',row['floorContactTicks'],flush=True)
 return {'schema':1,'kind':'g1-long-airborne-pass-feasibility','engine':'native MuJoCo '+mj.__version__,'device':'CPU','modelSha256':source['modelSha256'],'sourcePolicySha256':hashlib.sha256(source_bytes).hexdigest(),'sourceAcquiredCradleSha256':INIT_SHA,'additionalMinActualWorldForwardTravelM':.15,'previousAllGatesUnchanged':source['captureGate'],'nominalCases':cases,'notes':'Fixed nominal bank only. No learning, no mid-episode state edits, no respawn. Farther receiver spacing set at cold reset.'}
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);a=p.parse_args();r=evaluate()
 a.report.parent.mkdir(parents=True,exist_ok=True);a.report.write_text(json.dumps(r,indent=2,allow_nan=False)+'\n')
