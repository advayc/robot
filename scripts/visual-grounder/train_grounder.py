"""Train compact spatial patch-center MLP on actual rendered RGB markers.
Labels come from native simulator segmentation only. Validation calibrates
explicit abstention; sealed heldout is not opened by training/selection.
"""
from pathlib import Path
import json,hashlib,numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import log_loss
ROOT=Path(__file__).resolve().parents[2];CACHE=ROOT/'.cache/visual-grounder';OUT=ROOT/'public/policies/visual-grounder'
OUT.mkdir(parents=True,exist_ok=True)
SIZE=64;SPAN=2.1;COLORS=['red','green','blue'];RNG=np.random.default_rng(77213)
OFF=np.arange(-3,4);RR,CC=np.meshgrid(OFF,OFF,indexing='ij');RR=RR.ravel();CC=CC.ravel()
def pool(im):
 return np.asarray(im,dtype=np.float32).reshape(SIZE,2,SIZE,2,3).mean((1,3))/255.
def features(rgb,points):
 padded=np.pad(rgb,((3,3),(3,3),(0,0)))
 return padded[points[:,0,None]+3+RR,points[:,1,None]+3+CC].reshape(len(points),-1)
def labels_data(im,meta):
 rgb=pool(im)
 yy,xx=np.where(rgb.max(2)>.014)
 points=np.c_[yy,xx]
 # Include random unlit background to teach absence, plus all bright patches
 # and decoy/edge hard negatives from actual rendered pixels.
 points=np.unique(np.concatenate([points,RNG.integers(0,SIZE,(22,2))]),axis=0)
 y=np.zeros(len(points),dtype=np.int64)
 near=np.full(len(points),100.)
 for lab in meta['labels']:
  center=np.asarray(lab['centerPx'])/2-.5
  dist=np.linalg.norm(points-center,axis=1)
  take=(dist<=1.12)&(dist<near)
  y[take]=1+COLORS.index(lab['color'])+(0 if lab['full'] else 3);near[take]=dist[take]
 return features(rgb,points),y
def load(group):
 arr=np.load(CACHE/f'{group}.npz')['rgb']
 rows=json.load(open(CACHE/f'{group}.json'))
 return arr,rows
def appearance_data(im,seg):
 rgb=pool(im);sm=seg.reshape(SIZE,2,SIZE,2).transpose(0,2,1,3).reshape(SIZE,SIZE,4)
 labels=np.zeros((SIZE,SIZE),np.int64)
 for c in range(3):
  n=((sm==2*c)|(sm==2*c+1)).sum(2)
  labels[n>=1]=c+1
 # Identically colored non-target distractors cannot be safely learned as
 # different appearance classes. Exclude their actual pixels from this
 # auxiliary color-evidence training; center MLP learns spatial shape.
 excluded=((sm>=6)&(sm<=10)).any(2)
 yy,xx=np.where((labels>0)|((rgb.max(2)>.014)&~excluded))
 random=RNG.integers(0,SIZE,(18,2))
 points=np.unique(np.concatenate([np.c_[yy,xx],random]),axis=0)
 points=points[~excluded[points[:,0],points[:,1]]]
 return rgb[points[:,0],points[:,1]],labels[points[:,0],points[:,1]]
def probabilities(model,appearance,im):
 rgb=pool(im);yy,xx=np.where(rgb.max(2)>.014);points=np.c_[yy,xx]
 p=(model.predict_proba(features(rgb,points)) if len(points) else np.zeros((0,7)))
 e=(appearance.predict_proba(rgb[yy,xx]) if len(points) else np.zeros((0,4)))
 return points,p,e
def read(points,p,e,full,weak,partial,evidence,mincount,skip_radius=3.3):
 results={}
 for c,color in enumerate(COLORS):
  if not len(points):results[color]={'status':'absent'};continue
  f=p[:,c+1];u=p[:,c+4];ev=e[:,c+1];order=np.argsort(-f)
  peaks=[]
  for idx in order:
   if f[idx]<full:break
   pos=points[idx]
   if all(np.linalg.norm(pos-points[j])>skip_radius for j in peaks):peaks.append(idx)
  if len(peaks)>1:
   results[color]={'status':'uncertain'};continue
  if not peaks:
   results[color]={'status':'uncertain' if f.max()>=weak or u.max()>=partial or np.sum(ev>=evidence)>=mincount else 'absent'};continue
  i=peaks[0];dist=np.linalg.norm(points-points[i],axis=1)
  # Four-pixel safety margin in the pooled 64px camera covers the true
  # two-pixel radius plus partial/clipped localization uncertainty.
  # Separately learned RGB-fragment evidence catches a distant occluded
  # duplicate even if the shape-center model alone is overconfident.
  if np.any((dist>skip_radius)&((f>=weak)|(u>=partial))) or np.sum((dist>skip_radius)&(ev>=evidence))>=mincount or np.any(points[i]<4) or np.any(points[i]>SIZE-5):
   results[color]={'status':'uncertain'};continue
  region=(dist<=2)&(f>=max(weak,full*.65))
  center=np.average(points[region]+.5,axis=0,weights=f[region])
  results[color]={'status':'visible','forward':float((center[0]-SIZE/2)*(2*SPAN/SIZE)),'left':float((SIZE/2-center[1])*(2*SPAN/SIZE)),'confidence':float(f[i])}
 return results
def scoring(readings,rows):
 counts={'correct':0,'unsafeVisible':0,'unsafeAbsent':0,'abstained':0,'visibleCorrect':0,'visibleTruth':0,'uncertainTruth':0,'absentTruth':0,'localizationErrorsM':[]}
 for got,row in zip(readings,rows):
  for c in COLORS:
   truth=row['truth'][c];pred=got[c];status=pred['status']
   counts[truth+'Truth']+=1
   if status=='visible':
    lab=next((x for x in row['labels'] if x['color']==c and x['full']),None)
    if truth=='visible' and lab:
     target=lab['trueCenterWorldLocal'];err=float(np.hypot(pred['forward']-target[0],pred['left']-target[1]))
     if err<=.18:counts['correct']+=1;counts['visibleCorrect']+=1;counts['localizationErrorsM'].append(err)
     else:counts['unsafeVisible']+=1
    else:counts['unsafeVisible']+=1
   elif status=='absent':
    if truth=='absent':counts['correct']+=1
    else:counts['unsafeAbsent']+=1
   else:
    if truth=='uncertain':counts['correct']+=1
    else:counts['abstained']+=1
 return counts
def main():
 arr,rows=load('train');X=[];Y=[]
 for im,meta in zip(arr,rows):
  x,y=labels_data(im,meta);X.append(x);Y.append(y)
 X=np.concatenate(X);Y=np.concatenate(Y)
 print('raw labels',np.bincount(Y,minlength=7),flush=True)
 assert len(set(Y.tolist()))==7
 # Balanced sampled center/partial classes, and a separate larger background
 # set; all original render groups remain independent by seed.
 ix=[]
 for c in range(7):
  idx=np.flatnonzero(Y==c);count=6000 if c==0 else 3500
  ix.extend(RNG.choice(idx,size=count,replace=len(idx)<count))
 RNG.shuffle(ix);ix=np.array(ix);X=X[ix];Y=Y[ix]
 model=MLPClassifier(hidden_layer_sizes=(32,16),activation='relu',solver='adam',max_iter=65,batch_size=256,learning_rate_init=.003,alpha=.0001,random_state=77213)
 model.fit(X,Y);print('training',model.n_iter_,model.loss_,flush=True)
 assert model.classes_.tolist()==list(range(7))
 mask=np.load(CACHE/'train.npz')['segmentation']
 ax=[];ay=[]
 for im,seg in zip(arr,mask):
  x,y=appearance_data(im,seg);ax.append(x);ay.append(y)
 ax=np.concatenate(ax);ay=np.concatenate(ay)
 print('appearance raw',np.bincount(ay,minlength=4),flush=True)
 choice_ix=[]
 for c in range(4):
  idx=np.flatnonzero(ay==c);count=5000 if c==0 else 3500
  choice_ix.extend(RNG.choice(idx,count,replace=len(idx)<count))
 RNG.shuffle(choice_ix)
 appearance=MLPClassifier(hidden_layer_sizes=(12,),activation='relu',solver='adam',max_iter=45,batch_size=256,learning_rate_init=.003,alpha=.0001,random_state=77214)
 appearance.fit(ax[choice_ix],ay[choice_ix]);assert appearance.classes_.tolist()==[0,1,2,3]
 print('appearance training loss',appearance.loss_,flush=True)
 val,vr=load('val');scores=[probabilities(model,appearance,im)for im in val]
 choices=[]
 for full in [.55,.65,.75,.85,.90,.94]:
  for weak in [.22,.30,.38,.45]:
   for partial in [.35,.50,.65,.75]:
    if weak>=full:continue
    for evidence in [.45,.60,.75,.90]:
     for mincount in [1,2,3]:
      preds=[read(a,b,e,full,weak,partial,evidence,mincount)for a,b,e in scores]
      metrics=scoring(preds,vr)
      # Validation only; prefer zero unsafe confirmation before coverage.
      objective=(metrics['unsafeVisible'],metrics['unsafeAbsent'],-metrics['correct'],metrics['abstained'])
      choices.append((objective,full,weak,partial,evidence,mincount,metrics))
 choices.sort(key=lambda x:x[0])
 choice=choices[0];print('validation selected',choice[:6],{k:v for k,v in choice[-1].items()if k!='localizationErrorsM'},flush=True)
 _,full,weak,partial,evidence,mincount,met=choice
 # Synthetic exact browser nominal color may be brighter than native, so
 # retain raw RGB range normalization. Runtime inference is synchronous and
 # pure; no external model service or labels/geometry.
 layers=[]
 for w,b in zip(model.coefs_,model.intercepts_):
  layers.append({'inputs':w.shape[0],'outputs':w.shape[1],'weights':w.T.astype(np.float32).ravel().tolist(),'bias':b.astype(np.float32).tolist()})
 appearance_layers=[]
 for w,b in zip(appearance.coefs_,appearance.intercepts_):
  appearance_layers.append({'inputs':w.shape[0],'outputs':w.shape[1],'weights':w.T.astype(np.float32).ravel().tolist(),'bias':b.astype(np.float32).tolist()})
 artifact={'schema':1,'kind':'learned-planar-rgb-center-mlp','size':SIZE,'sensorSize':128,'window':7,'halfSpanM':SPAN,'layers':layers,'appearanceLayers':appearance_layers,'classes':['background','red-center','green-center','blue-center','red-uncertain','green-uncertain','blue-uncertain'],'thresholds':{'full':full,'weak':weak,'partial':partial,'separationPx':3.3,'borderPx':4,'evidence':evidence,'evidenceCount':mincount},'trainingSeed':77213,'trainRenderSeed':73111,'validationRenderSeed':73112,'trainingImages':len(arr),'validationImages':len(val),'trainRawRgbSha256':hashlib.sha256(arr.tobytes()).hexdigest(),'validationRawRgbSha256':hashlib.sha256(val.tobytes()).hexdigest(),'architecture':'7x7 RGB patch centered on 2x2-pooled 64px actual render, learned 147→32→16→7 ReLU MLP + softmax. Auxiliary learned 3→12→4 RGB fragment evidence makes occluded duplicates uncertain. No hand-coded color thresholds or scene coordinates in model.'}
 (OUT/'marker-grounder.json').write_text(json.dumps(artifact,separators=(',',':'))+'\n')
 (CACHE/'validation-report.json').write_text(json.dumps({'trainingClassCounts':np.bincount(Y,minlength=7).tolist(),'iterations':model.n_iter_,'trainLoss':model.loss_,'appearanceTrainingLoss':appearance.loss_,'selectedThresholds':artifact['thresholds'],'validationMetrics':met,'selectionCandidates':[{'objective':x[0],'full':x[1],'weak':x[2],'partial':x[3],'evidence':x[4],'evidenceCount':x[5],'metrics':{k:v for k,v in x[6].items()if k!='localizationErrorsM'}}for x in choices]},indent=2))
if __name__=='__main__':main()
