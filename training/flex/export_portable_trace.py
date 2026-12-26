"""Actual conventional native MuJoCo flex full-vertex reference, no learned solver.
One exact source medium material, free dynamic ball, explicit reset only. Export
frozen geometry, per-tick actual rigid ball pose and sampled actual mesh states.
"""
from __future__ import annotations
import argparse, hashlib, json, time
from pathlib import Path
import mujoco as mj
import numpy as np

ROOT=Path(__file__).resolve().parents[2];SOURCE=ROOT/'public/flex/net.xml'
SOURCE_SHA='579eb25f5a626812900264f6722dc76aa02292bc7664df28d1700a8d83ba2a22'
PINS=[0,1,2,3,4,5,6,7,8,9,17,18,26,27,35,36,44,45,53,54,62,63,71,72,73,74,75,76,77,78,79,80]
DT=.002;TICKS=1500;STRIDE=25;DROP=.37

def rounded(x):return np.round(np.asarray(x,dtype=np.float64),9).tolist()

def run():
    raw=SOURCE.read_bytes();digest=hashlib.sha256(raw).hexdigest();assert digest==SOURCE_SHA
    m=mj.MjModel.from_xml_string(raw.decode());d=mj.MjData(m);assert (m.nflex,m.nflexvert,m.nflexelem,m.neq)==(1,81,128,0) and abs(m.opt.timestep-DT)<1e-12
    bid=m.body('ball').id;gid=m.geom('ball').id;q=int(m.joint('ball_free').qposadr[0]);v=int(m.joint('ball_free').dofadr[0]);d.qpos[q+2]=.72+.1+DROP;mj.mj_forward(m,d)
    rest=d.flexvert_xpos.copy();faces=m.flex_elem.reshape(-1,3).copy();assert rest.shape==(81,3) and faces.shape==(128,3) and np.all(m.flex_vertbodyid[PINS]==0)
    masses=m.body_mass[m.flex_vertbodyid];moving=float(np.sum(masses));assert abs(moving-.1814814814814815)<1e-10
    edges=np.unique(np.sort(np.concatenate([faces[:,[0,1]],faces[:,[1,2]],faces[:,[0,2]]]),axis=1),axis=0);edge_rest=np.linalg.norm(rest[edges[:,1]]-rest[edges[:,0]],axis=1);assert np.all(edge_rest>0)
    frames=[];ball_poses=[];contact_ticks=[];peak=0.;anchor=0.;min_ball=float(d.qpos[q+2]);peak_edge=1.;first_pose=rounded(d.qpos[q:q+7]);start=time.perf_counter()
    def sample(k,touch):
        vertices=d.flexvert_xpos.copy();ratio=np.linalg.norm(vertices[edges[:,1]]-vertices[edges[:,0]],axis=1)/edge_rest
        frames.append(dict(tick=k,timeS=round(k*DT,9),verticesM=rounded(vertices.reshape(-1)),ballVelocity=rounded(d.qvel[v:v+6]),centerSagM=float(rest[40,2]-vertices[40,2]),maxEdgeStretchRatio=float(ratio.max()),ballFlexContact=touch))
    ball_poses.append(first_pose);sample(0,False)
    for k in range(1,TICKS+1):
        mj.mj_step(m,d);assert np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and np.isfinite(d.flexvert_xpos).all() and abs(d.time-k*DT)<1e-7
        vertices=d.flexvert_xpos;touch=any(gid in c.geom and 0 in c.flex and c.dist<=0 for c in d.contact)
        if touch:contact_ticks.append(k)
        peak=max(peak,float(rest[40,2]-vertices[40,2]));anchor=max(anchor,float(np.max(np.linalg.norm(vertices[PINS]-rest[PINS],axis=1))));min_ball=min(min_ball,float(d.qpos[q+2]));ratio=np.linalg.norm(vertices[edges[:,1]]-vertices[edges[:,0]],axis=1)/edge_rest;peak_edge=max(peak_edge,float(ratio.max()))
        ball_poses.append(rounded(d.qpos[q:q+7]))
        if k%STRIDE==0:sample(k,touch)
    wall=time.perf_counter()-start;assert not d.warning.number.any() and len(frames)==61 and len(ball_poses)==1501 and anchor<1e-7 and contact_ticks
    return dict(schemaVersion=1,kind='conventional-flex-portable-trace',solver='native MuJoCo finite-element elasticity',engine=mj.mj_versionString(),sourceSha256=digest,releaseEligible=False,settings=dict(material='medium',youngPa=40000,poisson=.25,thicknessM=.008,damping=.01,selfCollision=False,dropHeightM=DROP,gravityMps2=[0,0,-9.81],timestepS=DT,ticks=TICKS,sampleStride=STRIDE,positionRoundingDecimals=9,coordinateSystem='right-handed z-up, meters',dynamicBall=True),geometry=dict(restVerticesM=rounded(rest.reshape(-1)),triangles=faces.tolist(),pins=PINS,vertexMassKg=rounded(masses),declaredFlexMassKg=.3,movingVertexMassKg=moving,ballRadiusM=.1,ballMassKg=float(m.body_mass[bid]),ballInertiaKgM2=rounded(m.body_inertia[bid])),summary=dict(simulatedSeconds=float(d.time),contactSteps=len(contact_ticks),firstContactTick=contact_ticks[0],lastContactTick=contact_ticks[-1],peakCenterSagM=peak,anchorDriftM=anchor,minimumBallZM=min_ball,finalBallZM=float(d.qpos[q+2]),peakEdgeStretchRatio=peak_edge,warning=False,wallSeconds=wall,renderer=False),contactTicks=contact_ticks,ballPosePerTick=ball_poses,frames=frames)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);a=p.parse_args();r=run();a.out.write_text(json.dumps(r,separators=(',',':'),allow_nan=False)+'\n');print(r['summary'])
if __name__=='__main__':main()
