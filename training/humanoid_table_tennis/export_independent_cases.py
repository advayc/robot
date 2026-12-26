"""Reconstruct the exact native physically measured cold state for every fixed
holdout context. Preserve origins and failed cases; no future trajectory.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .physics import PaddleGrip
from .qualify_grip import face_court,moving

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--independent',required=True);p.add_argument('--output',required=True);a=p.parse_args()
 rp=Path(a.independent);report=json.loads(rp.read_text());g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);snap=face_court(g.prepare(.25,thumb1=0.));rows=[]
 for c in report['independent']:
  old=c['movingGrip'];geom=old['initial'];speed=old.get('command',[.12,0,0])[0] if old.get('command') else .12
  move=moving(g,snap,geom['center'],geom['faceTwistDegrees'],geom['angleDegrees'],True,speed)
  if move['qualified']!=old['qualified']:raise RuntimeError('Physical holdout cold state qualification mismatch')
  if not move['qualified']:
   rows.append({'index':c['index'],'movingGripQualified':False,'failure':move.get('failure','actual moving hold failed')});continue
  if not np.allclose(move['rootDisplacementM'],old['rootDisplacementM'],atol=1e-9,rtol=0):raise RuntimeError('Actual moving cold state did not reproduce')
  state={k:v.tolist() if hasattr(v,'tolist') else v for k,v in g.last_measured_state.items()};row={'index':c['index'],'movingGripQualified':True,'initialMeasuredMovingGripState':state,'coldFeed':c['active']['feed'],'activeParams':c['active']['params'],'passiveParams':c['passive']['params'],'manualNative':{k:{'legalReturn':c[k]['legalReturn'],'outgoingClearanceM':c[k]['outgoingClearanceM'],'actualTableEnergyValid':c[k]['actualTableEnergyValid'],'retainedGrip':c[k]['retainedGrip'],'recovered':c[k]['recovered']} for k in ('active','passive')}};rows.append(row);print(c['index'],move['qualified'],flush=True)
 report={'schemaVersion':1,'sourceIndependentSha256':hashlib.sha256(rp.read_bytes()).hexdigest(),'modelSha256':report['modelSha256'],'seed':report['seed'],'cases':rows,'scope':'Exact actual seeded moving-grip states and active/passive cold inputs; no future trajectories.'};Path(a.output).write_text(json.dumps(report,indent=2)+'\n')
if __name__=='__main__':main()
