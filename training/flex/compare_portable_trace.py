"""Verify independently generated native/WASM conventional flex trajectory evidence.
No neural solver, model training or timing ranking. The free rigid ball is not
interchanged with a prescribed NeDO collider. All gates are numerical/physical.
"""
from __future__ import annotations
import argparse, hashlib, json, math, statistics
from pathlib import Path

THRESHOLD_M=1e-6
THRESHOLD_QUAT=1e-6

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def diff(a,b):return max((abs(x-y) for x,y in zip(a,b,strict=True)),default=0.)

def compare(native_path,wasm_path):
    n=json.loads(native_path.read_text());w=json.loads(wasm_path.read_text());assert n['schemaVersion']==w['schemaVersion']==1 and n['kind']==w['kind']=='conventional-flex-portable-trace' and n['releaseEligible'] is w['releaseEligible'] is False
    assert n['sourceSha256']==w['sourceSha256']=='579eb25f5a626812900264f6722dc76aa02292bc7664df28d1700a8d83ba2a22';assert n['engine']==w['engine']=='4.2.0' and n['settings']==w['settings']
    g=n['geometry'];h=w['geometry'];assert g['triangles']==h['triangles'] and len(g['triangles'])==128 and g['pins']==h['pins'] and len(g['pins'])==32;assert len(g['restVerticesM'])==len(h['restVerticesM'])==243
    assert diff(g['restVerticesM'],h['restVerticesM'])<=THRESHOLD_M and diff(g['vertexMassKg'],h['vertexMassKg'])<=1e-9 and abs(g['movingVertexMassKg']-h['movingVertexMassKg'])<1e-9
    assert g['ballMassKg']==h['ballMassKg']==.15 and diff(g['ballInertiaKgM2'],h['ballInertiaKgM2'])<=1e-9
    assert len(n['frames'])==len(w['frames'])==61 and len(n['ballPosePerTick'])==len(w['ballPosePerTick'])==1501
    vertex_max=0.;velocity_max=0.;sample_contacts=True;sample_rows=[]
    for a,b in zip(n['frames'],w['frames'],strict=True):
        assert a['tick']==b['tick'] and a['timeS']==b['timeS'];assert len(a['verticesM'])==len(b['verticesM'])==243 and len(a['ballVelocity'])==len(b['ballVelocity'])==6
        ve=diff(a['verticesM'],b['verticesM']);vel=diff(a['ballVelocity'],b['ballVelocity']);vertex_max=max(vertex_max,ve);velocity_max=max(velocity_max,vel);sample_contacts &= a['ballFlexContact']==b['ballFlexContact'];assert math.isfinite(ve) and math.isfinite(vel);sample_rows.append(dict(tick=a['tick'],maxVertexCoordinateDifferenceM=ve,centerSagDifferenceM=abs(a['centerSagM']-b['centerSagM']),edgeStretchDifference=abs(a['maxEdgeStretchRatio']-b['maxEdgeStretchRatio'])))
    ball_pos=0.;ball_quat=0.
    for a,b in zip(n['ballPosePerTick'],w['ballPosePerTick'],strict=True):
        assert len(a)==len(b)==7;ball_pos=max(ball_pos,diff(a[:3],b[:3]));ball_quat=max(ball_quat,min(diff(a[3:],b[3:]),diff(a[3:],[-x for x in b[3:]])))
    assert n['summary']['contactSteps']==len(n['contactTicks']) and w['summary']['contactSteps']==len(w['contactTicks']);chronology=n['contactTicks']==w['contactTicks'];assert not n['summary']['warning'] and not w['summary']['warning'] and not n['summary']['renderer'] and not w['summary']['renderer']
    def gravity(r):
        z=[x[2] for x in r['ballPosePerTick'][:r['summary']['firstContactTick']]];dt=r['settings']['timestepS'];assert len(z)>5;return statistics.median((z[i+1]-2*z[i]+z[i-1])/(dt*dt) for i in range(1,len(z)-1))
    ng,wg=gravity(n),gravity(w)
    sag=abs(n['summary']['peakCenterSagM']-w['summary']['peakCenterSagM']);edge=abs(n['summary']['peakEdgeStretchRatio']-w['summary']['peakEdgeStretchRatio']);actual=bool(vertex_max<=THRESHOLD_M and ball_pos<=THRESHOLD_M and ball_quat<=THRESHOLD_QUAT and chronology and sample_contacts and sag<=THRESHOLD_M and edge<=1e-6 and n['summary']['anchorDriftM']<1e-7 and w['summary']['anchorDriftM']<1e-7)
    return dict(schemaVersion=1,kind='conventional-flex-portable-parity',releaseEligible=False,nedoExecuted=False,sourceSha256=n['sourceSha256'],nativeSha256=sha(native_path),wasmSha256=sha(wasm_path),actualParityPass=actual,thresholds=dict(vertexCoordinateM=THRESHOLD_M,freeBallPositionM=THRESHOLD_M,quaternionComponent=THRESHOLD_QUAT,centerSagM=THRESHOLD_M,edgeStretchRatio=1e-6,exactContactChronology=True),metrics=dict(vertexFrames=61,verticesPerFrame=81,rigidBallPoseTicks=1501,maxVertexCoordinateDifferenceM=vertex_max,maxBallPositionDifferenceM=ball_pos,maxBallQuaternionComponentDifference=ball_quat,maxSampledBallVelocityComponentDifference=velocity_max,exactContactChronology=chronology,exactSampleContactFlags=sample_contacts,peakCenterSagDifferenceM=sag,peakEdgeStretchDifference=edge,nativePreContactGravityMps2=ng,wasmPreContactGravityMps2=wg),nativeSummary=n['summary'],wasmSummary=w['summary'],samples=sample_rows,scope='Same existing conventional MuJoCo dynamic rigid-ball/net source; no neural solver. Coordinates rounded 9 decimal places before portability comparison. Wall timing includes different language/runtime diagnostics on shared CPU, not renderer or GPU benchmark.')

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--native',type=Path,required=True);p.add_argument('--wasm',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args();r=compare(a.native,a.wasm);a.out.write_text(json.dumps(r,indent=2,allow_nan=False)+'\n');print(r['actualParityPass'],r['metrics'])
if __name__=='__main__':main()
