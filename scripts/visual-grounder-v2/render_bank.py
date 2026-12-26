"""Independent V2 actual native planar RGB bank with visibility supervision.
Segmentation ID render is used only to generate supervised training labels.
No object coordinates or segmentation labels enter learned inference.
"""
import argparse,json,hashlib
from pathlib import Path
import numpy as np,mujoco as mj
from PIL import Image
ROOT=Path(__file__).resolve().parents[2];OUT=ROOT/'.cache/visual-grounder-v2'
OUT.mkdir(parents=True,exist_ok=True)
N=128;S=64;SPAN=2.1;RAD=.14
PALETTE=np.array([[255,51,68],[40,201,112],[51,102,255]],float)/255.
COLORS=['red','green','blue']
def make():
 parts=[]
 for c in range(3):
  for dup in range(2):parts.append(f'<geom name="marker_{c}_{dup}" type="cylinder" pos="10 10 .004" size=".14 .002" rgba="1 1 1 1" contype="0" conaffinity="0"/>')
 for j in range(5):parts.append(f'<geom name="distractor_{j}" type="box" pos="10 10 .008" size=".14 .14 .002" rgba="1 1 1 1" contype="0" conaffinity="0"/>')
 for j in range(3):parts.append(f'<geom name="cover_{j}" type="box" pos="10 10 .015" size=".185 .185 .002" rgba=".58 .62 .65 1" contype="0" conaffinity="0"/>')
 xml='<mujoco><visual><global offwidth="128" offheight="128"/><quality offsamples="4" shadowsize="0"/><headlight ambient=".7 .7 .7" diffuse=".3 .3 .3" specular="0 0 0"/></visual><worldbody><camera name="sensor" pos="0 0 8" quat=".70710678 0 0 -.70710678" projection="orthographic" fovy="4.2"/>'+''.join(parts)+'</worldbody></mujoco>'
 return mj.MjModel.from_xml_string(xml),xml
def color_variant(rng,c,group):
 # Vary explicit rendered material reflectance, not post-render RGB arrays.
 if group=='heldout':
  power=rng.uniform(.32,.95);mix=rng.uniform(.00,.24)
 elif group=='val':
  power=rng.uniform(.34,.99);mix=rng.uniform(0,.22)
 else:
  power=rng.uniform(.32,1.04);mix=rng.uniform(0,.25)
 return np.clip((PALETTE[c]*(1-mix)+mix*rng.uniform(.35,.75,3))*power,0,1)
def scene(m,d,renderer,rng,group,index):
 # Camera position and heading deliberately independent between split families.
 if group=='heldout':yaw=rng.choice([-1,1])*rng.uniform(2.02,3.12);origin=rng.uniform(-2.,2.,2)
 elif group=='val':yaw=rng.choice([-1,1])*rng.uniform(1.36,2.00);origin=rng.uniform(-1.5,1.5,2)
 else:yaw=rng.uniform(-1.35,1.35);origin=rng.uniform(-1.,1.,2)
 rot=np.array([[np.cos(yaw),-np.sin(yaw)],[np.sin(yaw),np.cos(yaw)]])
 def world(local):return origin+rot@local
 m.cam_pos[0]=[origin[0],origin[1],8]
 a=yaw-np.pi/2;m.cam_quat[0]=[np.cos(a/2),0,0,np.sin(a/2)]
 # Actual renderer illumination variation. Materials still matte/flat, as the
 # isolated browser paint camera is unlit in normal mode.
 if group=='heldout':
  m.vis.headlight.ambient[:]=rng.uniform(.44,.82,3);m.vis.headlight.diffuse[:]=rng.uniform(.15,.34,3)
 else:
  m.vis.headlight.ambient[:]=rng.uniform(.58,.78,3);m.vis.headlight.diffuse[:]=rng.uniform(.18,.35,3)
 m.geom_pos[:,:2]=origin+np.array([10.,10.])
 m.geom_rgba[:]=[.5,.5,.5,1]
 m.geom_quat[:]=[1,0,0,0]
 placed=[];targets=[]
 def sample_point(edge=False):
  for tries in range(80):
   p=rng.uniform(-1.83,1.83,2)
   if edge:p[rng.integers(2)]=rng.choice([-1,1])*rng.uniform(1.96,2.15)
   if all(np.linalg.norm(p-o)>.30 for o in placed):placed.append(p);return p
  return rng.uniform(-1.8,1.8,2)
 challenge=index%8
 # 0 clean, 1 dim, 2 distractor, 3 partial, 4 full-cover, 5 duplicate, 6 clipped, 7 mixed.
 special=index%3
 for c in range(3):
  count=2 if challenge in (5,7) and c==special else 1
  if challenge==1 and c==special and rng.random()<.35:count=0
  for dup in range(count):
   g=2*c+dup;p=sample_point(challenge==6 and c==special and dup==0)
   # Close but distinct duplicate discs at independent angles. Overlap is
   # possible and explicitly labeled by actual depth-tested segmentation.
   if dup==1 and challenge in (5,7) and rng.random()<.60:
    prev=next(x[2] for x in targets if x[1]==c and x[0]%2==0);a=rng.uniform(-np.pi,np.pi);p=np.clip(prev+np.array([np.cos(a),np.sin(a)])*rng.uniform(.16,.36),-1.92,1.92)
   # Disc radius varies slightly with fabrication/placement geometry; exact
   # test camera span and normal browser disc radius remain fixed.
   radius=RAD*rng.uniform(.89,1.11)
   m.geom_pos[g]=[*world(p),.004];m.geom_size[g]=[radius,.002,0]
   m.geom_rgba[g]=[*color_variant(rng,c,group),1]
   targets.append((g,c,p,radius))
 if challenge in (2,7,3,5):
  for j in range(1+rng.integers(3)):
   g=6+j;p=sample_point()
   c=int(rng.integers(3));m.geom_pos[g]=[*world(p),.008]
   # Near-color non-round decoys incl squares with similar area/aspect,
   # thin strips, and rotated boxes. No indistinguishable identical discs.
   if rng.random()<.55:m.geom_size[g]=[rng.uniform(.11,.15),rng.uniform(.11,.15),.002]
   else:m.geom_size[g]=[rng.uniform(.05,.10),rng.uniform(.18,.28),.002]
   theta=rng.uniform(-np.pi,np.pi);m.geom_quat[g]=[np.cos(theta/2),0,0,np.sin(theta/2)]
   m.geom_rgba[g]=[*color_variant(rng,c,group),1]
 if challenge in (3,4,5,7):
  g=11+special;m0=next((x for x in targets if x[1]==special and x[0]%2==(1 if challenge==5 else 0)),None)
  if m0 is not None:
   center=m0[2].copy()
   if challenge==4:size=[.185,.185,.002]
   elif challenge==5 and rng.random()<.30:size=[.14,.14,.002]
   else:
    axis=int(rng.integers(2));center[axis]+=rng.choice([-1,1])*rng.uniform(.055,.17)
    size=[.19,.19,.002];size[axis]=rng.uniform(.055,.12)
    a=rng.uniform(-.75,.75);m.geom_quat[g]=[np.cos(a/2),0,0,np.sin(a/2)]
   m.geom_pos[g]=[*world(center),.015];m.geom_size[g]=size
   m.geom_rgba[g]=[*rng.uniform(.35,.68,3),1]
 mj.mj_forward(m,d)
 renderer.disable_segmentation_rendering();renderer.update_scene(d,camera='sensor');im=renderer.render().copy()
 renderer.enable_segmentation_rendering();renderer.update_scene(d,camera='sensor');seg=renderer.render().copy()
 # Native render is top-down. Convert to the browser WebGL bottom-up reading.
 im=im[::-1].copy();seg=seg[::-1,:,0].copy()
 labels=[]
 for g,c,local,rad in targets:
  pix=np.argwhere(seg==g)
  if not len(pix):continue
  expected=np.pi*(rad*N/(2*SPAN))**2
  edge=bool(np.any((pix==0)|(pix==N-1)))
  # Pixel truth from actual depth-tested segmentation ID camera.
  center=pix.mean(0)+.5
  ratio=len(pix)/expected
  full=ratio>=.79 and not edge
  labels.append({'color':COLORS[c],'id':g,'full':bool(full),'edge':edge,'visibleFraction':float(ratio),'centerPx':center.tolist(),'trueCenterWorldLocal':local.tolist(),'radiusM':float(rad)})
 # Actual rendered distractor pixels (not marker labels), used only for hard
 # labelled negatives during training, never exposed to inference.
 decoys=[np.argwhere(seg==g).mean(0).tolist() for g in range(6,11) if np.any(seg==g)]
 truth={}
 for c in COLORS:
  v=[x for x in labels if x['color']==c]
  truth[c]='absent' if not v else 'visible' if len(v)==1 and v[0]['full'] else 'uncertain'
 return im,seg.astype(np.int8),{'group':group,'index':index,'challenge':challenge,'cameraYaw':float(yaw),'cameraOrigin':origin.tolist(),'labels':labels,'decoyCentersPx':decoys,'truth':truth}
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--split',choices=['train','val','heldout'],required=True);args=p.parse_args()
 m,xml=make();d=mj.MjData(m);renderer=mj.Renderer(m,width=N,height=N)
 splits=[('train',85131,416),('val',85132,120),('heldout',85133,192)]
 splits=[x for x in splits if x[0]==args.split]
 try:
  for group,seed,count in splits:
   rng=np.random.default_rng(seed);images=[];masks=[];metadata=[]
   for i in range(count):
    im,mask,row=scene(m,d,renderer,rng,group,i);images.append(im);masks.append(mask);metadata.append(row)
   arr=np.stack(images)
   np.savez_compressed(OUT/f'{group}.npz',rgb=arr,segmentation=np.stack(masks))
   (OUT/f'{group}.json').write_text(json.dumps(metadata,indent=2))
   Image.fromarray(arr[2][::-1]).save(OUT/f'{group}-render.png')
   print(group,len(arr),hashlib.sha256(arr.tobytes()).hexdigest(),np.bincount([x['challenge']for x in metadata]).tolist(),flush=True)
  (OUT/'scene.xml').write_text(xml)
 finally:renderer.close()
if __name__=='__main__':main()
