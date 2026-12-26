"""Recompute source-derived support-vertex collision meshes from authorized STL files.

No download, no network, no mesh reconstruction from screenshots. Supply the
pinned Menagerie `unitree_g1/assets` directory; source blob hashes must match.
"""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
from .articulated_hands import SRC,REF


def directions(n,angle=0):
    k=np.arange(n);z=1-2*(k+.5)/n;a=k*np.pi*(3-np.sqrt(5))+angle;xy=np.sqrt(1-z*z);return np.stack([xy*np.cos(a),xy*np.sin(a),z],axis=1)

def support(pts,dirs):
    values=[];idx=[]
    for i in range(0,len(dirs),32):
        score=pts@dirs[i:i+32].T;j=score.argmax(axis=0);idx.extend(j.tolist());values.extend(score[j,np.arange(len(j))].tolist())
    return np.asarray(values),idx

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--assets',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    expected=json.loads((SRC/'articulated-hulls.json').read_text());assert expected['reference']==REF
    result={}
    for name,record in expected['meshes'].items():
        b=(a.assets/(name+'.STL')).read_bytes();digest=hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest();assert digest==record['sourceBlobSha']
        n=int.from_bytes(b[80:84],'little');assert len(b)==84+50*n and n==record['triangles'];dt=np.dtype([('normal','<f4',3),('v','<f4',(3,3)),('attr','<u2')]);raw=np.frombuffer(b,offset=84,dtype=dt)['v'].reshape(-1,3);_,first=np.unique(raw,axis=0,return_index=True);pts=raw[np.sort(first)].astype(float);assert len(pts)==record['uniqueVertices']
        train=np.concatenate([directions(1536),np.eye(3),-np.eye(3)]);_,idx=support(pts,train);compact=pts[list(dict.fromkeys(idx))];test=directions(3072,.381);full,_=support(pts,test);sub,_=support(compact,test);loss=float(np.max(full-sub));assert loss<.0005
        result[name]={**record,'vertices':compact.tolist(),'maxSampledSupportDeficitM':loss};print(name,len(compact),loss,flush=True)
    a.out.write_text(json.dumps({**expected,'meshes':result},allow_nan=False)+'\n')
if __name__=='__main__':main()
