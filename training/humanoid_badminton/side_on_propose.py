"""Physical cross-court feed candidates from measured racket motion. No score
from this prediction; full MuJoCo reproduction is mandatory."""
import json,gzip,itertools,numpy as np
from pathlib import Path
base=Path(__import__('os').environ.get('BADMINTON_SIDE_ON_WORK','/tmp'));rows=json.loads((base/'badminton-side-on-motion.json').read_text());dt=.004;g=np.array([0,0,-9.81]);drag=.2;v0=np.array(list(itertools.product(np.linspace(-7,7,29),np.linspace(-6,-.25,24),np.linspace(-8,2,41))));cands=[]
for a in rows:
 if not a['retainedGrip'] or not a['recovered'] or a['robotNetContact'] or a['racketNetContact']:continue
 for t in a['trace']:
  n=np.array(t['racketNormal']);n*=np.sign(n[1]);pos=np.array(t['racketCenter']);rv=np.array(t['racketVelocity']);time=t['t']
  if not .22<time<.85 or pos[2]<.75 or not .65<pos[1]<.97 or n[1]<.05 or n[2]<.65 or np.linalg.norm(rv)<.3:continue
  target=pos+n*.027;rel=(v0-rv)@n;out=v0-1.48*rel[:,None]*n;inds=np.where((rel<-.1)&(out[:,1]>.12)&(out[:,2]>.3)&(np.linalg.norm(v0,axis=1)<=11.2))[0]
  if not len(inds):continue
  # outgoing actual drag model mathematical proposal only.
  pp=np.repeat(target[None,:],len(inds),axis=0);vv=out[inds].copy();cross=np.full(len(inds),np.nan);land=np.full((len(inds),2),np.nan)
  for k in range(600):
   vv+=dt*(g-drag*np.linalg.norm(vv,axis=1)[:,None]*vv);pp+=dt*vv
   c=np.isnan(cross)&(pp[:,1]>=1)&(pp[:,2]>.025);cross[c]=pp[c,2]-1.524-.075
   l=np.isnan(land[:,0])&(pp[:,2]<.025)&(vv[:,2]<0);land[l]=pp[l,:2]
   if np.all(~np.isnan(land[:,0])):break
  ok=np.where((cross>.045)&(land[:,1]>1.03)&(land[:,1]<7.6)&(abs(land[:,0]-.5)<2.4))[0];ids=inds[ok]
  if not len(ids):continue
  bp=np.repeat(target[None,:],len(ids),axis=0);bv=v0[ids].copy();inc=np.full(len(ids),np.nan);valid=np.ones(len(ids),bool)
  for k in range(round(time/dt)):
   old=bp.copy();speed=np.linalg.norm(bv,axis=1);valid&=speed<40;bv[~valid]=0;bv-=dt*(g-drag*np.linalg.norm(bv,axis=1)[:,None]*bv);bp-=dt*bv
   c=np.isnan(inc)&(old[:,1]<1)&(bp[:,1]>=1);inc[c]=bp[c,2]-1.524-.075
  good=np.where(valid&(inc>.045)&(bp[:,1]>1.015)&(bp[:,1]<7)&(bp[:,2]>1.62)&(bp[:,2]<5.8)&(abs(bp[:,0]-.5)<2.45)&(np.linalg.norm(bv,axis=1)<35))[0]
  for j in good:
   k=ok[j];rank=abs(cross[k]-.20)+.12*abs(land[k,1]-2.3)+.05*abs(land[k,0]-.5)
   cands.append({'rank':float(rank),'twist':a['twist'],'speed':a['speed'],'params':a['params'],'serve':{'position':bp[j].tolist(),'velocity':bv[j].tolist()},'predictedContactPoint':target.tolist(),'predictedTime':float(time),'predictedContactVelocity':v0[ids[j]].tolist(),'predictedClearance':float(cross[k]),'predictedLanding':land[k].tolist()})
cands.sort(key=lambda x:x['rank']);sel=[];seen=set()
for c in cands:
 k=(*np.round(c['params'],2),*np.round(c['serve']['position'],1),*np.round(c['serve']['velocity'],1));
 if k in seen:continue
 seen.add(k);sel.append(c)
 if len(sel)>=40:break
(base/'badminton-side-on-candidates.json').write_text(json.dumps(sel,indent=2));print('plausible crosscourt',len(cands),sel[:2],flush=True)
