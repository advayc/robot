import runpy,json,math,hashlib,argparse
from pathlib import Path
s=runpy.run_path(str(Path(__file__).with_name('teammate_receiver_capture.py')));np=s['np'];mj=s['mj'];make_pair=s['make_pair'];prepare=s['prepare'];execute=s['execute'];t=s['t'];p=s['p'];xml,f=make_pair(p,.65,x_offset=1.,yaw_b=math.pi);m=mj.MjModel.from_xml_string(xml);prep=prepare(m,t,f,.2,.2,'right');assert prep[0]['valid']
nom=np.array([.03,0.,.3,-.3]);out=[]
for seed,count,split in ((35731,24,'calibration'),(49037,24,'heldout')):
 rng=np.random.default_rng(seed)
 for i,x in enumerate([nom]+[nom+rng.uniform(-1,1,4)*[.025,.020,.025,.10] for _ in range(count)]):
  a=execute(m,f,prep,x,(-.3,-.4,0.,0.,.12,.12),.25,.08,.2,1.5,1.,1.,0.,True);a.update(seed=seed,index=i,split=split);out.append(a);print(split,i,a.get('actualSourcePairHealthy'),a.get('ballQvel'),flush=True)
args=argparse.ArgumentParser();args.add_argument('--out',type=Path,default=Path('reports/volleyball/receiver-curriculum/actual-a-release-states.json'));a=args.parse_args();a.out.write_text(json.dumps({'schemaVersion':1,'kind':'actual-A-release-states-for-isolated-B-receiver','pairModelSha256':hashlib.sha256(xml.encode()).hexdigest(),'fingerTargets':f,'scope':'Actual source pair rollouts from independent seeds, B physical state and free ball state captured at first observed A release; isolated receiver reset only.', 'states':out},indent=2,allow_nan=False)+'\n')
