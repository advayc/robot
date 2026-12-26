"""Reproduce conservative G1 hand-contact hulls from two pinned BSD-licensed STLs.

Usage: python build_hand_contact.py /path/to/official/unitree_g1/assets /path/to/output.json
The input meshes must be fetched from the exact Menagerie revision listed below.
"""
import hashlib,json,struct,sys
from pathlib import Path
import numpy as np
from scipy.spatial import ConvexHull
SOURCE_REVISION="0b8773ab17a2472e819ac366cd9f73d4df352435"
EXPECTED=json.loads((Path(__file__).resolve().parents[2]/"public/embodiments/g1-hand-contact-hulls.json").read_text())
def directions(n):
    i=np.arange(n);z=1-(2*i+1)/n;r=np.sqrt(1-z*z);theta=np.pi*(3-np.sqrt(5))*i
    return np.c_[r*np.cos(theta),r*np.sin(theta),z]
def build(assets):
    result={"sourceRevision":SOURCE_REVISION,"license":"BSD-3-Clause Unitree Robotics","method":"Conservative convex hull using original hand STL extremal support vertices in 512 Fibonacci directions plus six axis directions. No vertex extends beyond original visual mesh; max observed support deficit measured in 4096 independent directions plus axes.","hands":{}}
    tests=np.vstack([directions(4096),np.eye(3),-np.eye(3)])
    samples=np.vstack([directions(512),np.eye(3),-np.eye(3)])
    for side in ('left','right'):
        raw=(Path(assets)/f'{side}_rubber_hand.STL').read_bytes()
        digest=hashlib.sha256(raw).hexdigest()
        if EXPECTED:assert digest==EXPECTED["hands"][side]["sourceSha256"], 'unexpected source mesh'
        n=struct.unpack_from('<I',raw,80)[0];assert len(raw)==84+50*n
        facets=np.frombuffer(raw,dtype=np.dtype([('normal','<f4',(3,)),('triangle','<f4',(3,3)),('attribute','<u2')]),count=n,offset=84)
        vertices=np.unique(facets['triangle'].reshape(-1,3).astype(float),axis=0)
        hull=ConvexHull(vertices);points=vertices[hull.vertices]
        compact=points[np.unique(np.argmax(samples@points.T,axis=1))]
        deficit=np.max(tests@points.T,axis=1)-np.max(tests@compact.T,axis=1)
        offset=[.0415,.003 if side=='left' else -.003,0]
        result["hands"][side]={"source":f"unitree_g1/assets/{side}_rubber_hand.STL","sourceSha256":digest,"sourceTriangles":n,"body":f"{side}_wrist_yaw_link","meshName":f"{side}_rubber_hand_contact_hull","geomName":f"{side}_rubber_hand_contact","geomPos":offset,"vertices":compact.tolist(),"boundingMinBody":(points.min(0)+offset).tolist(),"boundingMaxBody":(points.max(0)+offset).tolist(),"hullVolumeM3":hull.volume,"exactHullVertexCount":len(points),"maxSampledSupportDeficitM":float(deficit.max())}
    return result
if __name__=='__main__':
    result=build(sys.argv[1]);Path(sys.argv[2]).write_text(json.dumps(result,separators=(',',':'))+'\n')
