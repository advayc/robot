"""Fit a visibility-specific local RGB gate on a NEW native bank.
No V1 holdout, V2 calibration, or V2 holdout is opened by this training.
Actual depth-tested segmentation determines when a marker is partially hidden.
"""
from pathlib import Path
import hashlib,json,numpy as np
from sklearn.neural_network import MLPClassifier
ROOT=Path(__file__).resolve().parents[2];CACHE=ROOT/'.cache/visual-grounder-v2';OUT=CACHE/'visibility-weights.json'
RNG=np.random.default_rng(85140);SIZE=64;WINDOW=9;COLORS=['red','green','blue'];R=WINDOW//2
OFF=np.arange(-R,R+1);RR,CC=np.meshgrid(OFF,OFF,indexing='ij');RR=RR.ravel();CC=CC.ravel()
def feature(im,y,x,c):
 pooled=np.asarray(im,dtype=np.float32).reshape(64,2,64,2,3).mean((1,3))/255.
 pad=np.pad(pooled,((R,R),(R,R),(0,0)));y=int(np.clip(y,0,63));x=int(np.clip(x,0,63));one=np.eye(3,dtype=np.float32)[c]
 return np.r_[pad[y+R+RR,x+R+CC].reshape(-1),one]
def point(lab):return np.asarray(lab['centerPx'])/2-.5
def sample(im,seg,row):
 X=[];Y=[]
 def add(y,x,c,label):X.append(feature(im,y,x,c));Y.append(label)
 for lab in row['labels']:
  c=COLORS.index(lab['color']);p=point(lab)
  others=[point(x) for x in row['labels'] if x['color']==lab['color'] and x['id']!=lab['id']]
  if others and min(np.linalg.norm(x-p) for x in others)>4.5:
   # A distant duplicate cannot be classified from a local patch; prior
   # whole-frame uncertainty remains responsible for that ambiguity.
   continue
  complete=bool(lab['full'] and not others)
  cls=2 if complete else 1
  for dy,dx in [(0,0),(-1,0),(1,0),(0,-1),(0,1),(-1,-1),(1,1),(-1,1),(1,-1)]:
   y,x=np.rint(p+np.array([dy,dx])).astype(int);add(y,x,c,cls)
  # The same geometric patch queried with a different color is a hard
  # negative; target identity is a one-hot input, never a world coordinate.
  for wrong in [i for i in range(3) if i!=c]:add(*np.rint(p).astype(int),wrong,0)
 for center in row['decoyCentersPx']:
  p=np.asarray(center)/2-.5
  for c in range(3):
   for dy,dx in [(0,0),(-1,0),(1,0),(0,-1),(0,1)]:add(*np.rint(p+[dy,dx]).astype(int),c,0)
 for _ in range(4):
  y,x=RNG.integers(0,64,2)
  # Actual native seg ensures no mislabeled object fragment. Includes
  # neutral cover/background if not intersecting any target mask.
  block=seg[max(0,2*y-8):min(128,2*y+9),max(0,2*x-8):min(128,2*x+9)]
  if not ((block>=0)&(block<6)).any():add(y,x,int(RNG.integers(3)),0)
 return X,Y

def main():
 arr=np.load(CACHE/'train.npz');rgb=arr['rgb'];seg=arr['segmentation'];rows=json.loads((CACHE/'train.json').read_text());X=[];Y=[]
 assert len(rgb)==416
 for im,m,row in zip(rgb,seg,rows):
  x,y=sample(im,m,row);X+=x;Y+=y
 X=np.asarray(X,np.float32);Y=np.asarray(Y,np.int64);print('raw visibility labels',np.bincount(Y,minlength=3),flush=True)
 ix=[]
 for c in range(3):
  q=np.flatnonzero(Y==c);assert len(q)>200;ix.extend(RNG.choice(q,size=4400,replace=len(q)<4400))
 RNG.shuffle(ix);mod=MLPClassifier(hidden_layer_sizes=(32,16),activation='relu',solver='adam',alpha=.0008,batch_size=128,learning_rate_init=.0015,max_iter=55,random_state=85140,tol=.00008)
 mod.fit(X[ix],Y[ix]);print('visibility model',mod.n_iter_,mod.loss_,flush=True)
 layers=[]
 for w,b in zip(mod.coefs_,mod.intercepts_):layers.append({'inputs':w.shape[0],'outputs':w.shape[1],'weights':w.T.astype(np.float32).ravel().tolist(),'bias':b.astype(np.float32).tolist()})
 a={'schema':1,'kind':'learned-local-rgb-visibility-v2','sensorSize':128,'pooledSize':64,'window':9,'halfSpanM':2.1,'layers':layers,'classes':['not-target','partial-or-near-duplicate','complete'],'trainingSeed':85140,'trainRenderSeed':85131,'validationRenderSeed':85132,'trainImages':416,'validationImages':120,'trainRgbSha256':hashlib.sha256(rgb.tobytes()).hexdigest(),'trainClassCounts':np.bincount(Y,minlength=3).tolist(),'balancedClassCounts':[4400]*3,'iterations':mod.n_iter_,'trainLoss':float(mod.loss_),'sourceV1Sha256':'f6ef88cf7055b8aa0da3e7ab0e47215696e438294d302f7bfc4d93316be69466'}
 OUT.write_text(json.dumps(a,separators=(',',':'))+'\n')
if __name__=='__main__':main()
