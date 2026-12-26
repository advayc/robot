"""Export one verified actual cold physics setup, not a motion recording.
The physical moving grip is independently reconstructed before the new feed.
The exported model and controller state enable future native/WASM parity.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
from .physics import PaddleGrip
from .return_env import TableReturn
from .qualify_grip import face_court,moving

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--paddle-material',required=True);p.add_argument('--calibration',required=True);p.add_argument('--outdir',required=True);a=p.parse_args()
 bank=json.loads(Path(a.calibration).read_text());chosen=next((r for r in bank if r['legalReturn']),None)
 if chosen is None:raise RuntimeError('Actual calibrated legal return required')
 g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);snap=face_court(g.prepare(.25,thumb1=0.));c=chosen['candidate'];move=moving(g,snap,c['center'],c['twist']);e=TableReturn(g,a.material,a.paddle_material)
 if not move['qualified']:raise RuntimeError('Moving grip failed at exact reconstructed cold setup')
 state=g.last_measured_state;res=e.trial(state,chosen['feed'],chosen['params'])
 if not res['legalReturn']:raise RuntimeError('Exact physical return failed on nominal replay')
 # Contract contains current physical state and inputs only, no future pose,
 # contact, velocity trajectory or score commands. Original actor remains
 # external and must be exactly sourced, independently run by the solver.
 cold={k:v.tolist() if hasattr(v,'tolist') else v for k,v in state.items()};out=Path(a.outdir);out.mkdir(parents=True,exist_ok=True)
 model=out/'g1-table-tennis.xml';model.write_text(e.xml);actor=Path(a.assets)/'velocity.onnx';contract={'schemaVersion':1,'physicsDt':e.dt,'actorControlPeriod':.02,'modelSha256':hashlib.sha256(model.read_bytes()).hexdigest(),'actorSha256':hashlib.sha256(actor.read_bytes()).hexdigest(),'actorJointNames':g.a.names,'defaultJointPos':g.a.default.tolist(),'actionScale':g.a.scale.tolist(),'tableMaterialSha256':e.material_sha,'paddleMaterialSha256':e.paddle_material_sha,'initialMeasuredMovingGripState':cold,'coldFeed':chosen['feed'],'motorParams':chosen['params'],'episodeSeconds':3.,'scope':'Exact actual measured moving-grip cold setup, single native selected physical legal return. No future state playback, no full match or browser claim.'};(out/'g1-table-tennis.json').write_text(json.dumps(contract,indent=2)+'\n');(out/'nominal-native-replay.json').write_text(json.dumps({'movingGrip':move,'result':res},indent=2)+'\n');print(contract['modelSha256'],res['legalReturn'],res['tableRebounds'],res['outgoingClearanceM'],flush=True)
if __name__=='__main__':main()
