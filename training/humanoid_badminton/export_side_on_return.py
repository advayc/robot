"""Exact actual cold states and controls for independent side-on WASM parity.
No future physical poses, output velocities, scoring outcomes used as inputs.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .env import z_to
from .grip_probe import Grip
from .free_racket_strike import FreeStrike

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material-report',required=True);p.add_argument('--native-report',required=True);p.add_argument('--outdir',required=True);a=p.parse_args()
 native=Path(a.native_report);report=json.loads(native.read_text());g=Grip(a.articulated_model,a.articulated_report,a.assets);e=FreeStrike(g,a.material_report);out=Path(a.outdir);out.mkdir(parents=True,exist_ok=True);xml=out/'g1-side-on-badminton.xml';xml.write_text(e.xml);assert hashlib.sha256(xml.read_bytes()).hexdigest()==report['modelSha256'];cases=[]
 for r in report['independent']:
  if not r['movingGrip']['qualifiedActualMovingGrip']:
   cases.append({'index':r['index'],'movingGripQualified':False});continue
  feed=r['active']['serve'];cases.append({'index':r['index'],'movingGripQualified':True,'initialMeasuredMovingGripState':r['initialMeasuredMovingGripState'],'coldShuttleQpos':feed['position']+z_to(-np.asarray(feed['velocity'])).tolist(),'coldShuttleQvel':feed['velocity']+[0.,0.,0.],'activeParams':r['active']['params'],'passiveParams':r['passive']['params']})
 n=report['nominal'];feed=n['result']['serve'];nominal={'index':'nominal','movingGripQualified':True,'initialMeasuredMovingGripState':n['initialMeasuredMovingGripState'],'coldShuttleQpos':feed['position']+z_to(-np.asarray(feed['velocity'])).tolist(),'coldShuttleQvel':feed['velocity']+[0.,0.,0.],'activeParams':n['result']['params'],'passiveParams':[0,0,0,0,0,.12,.32]}
 contract={'schemaVersion':1,'modelSha256':report['modelSha256'],'actorSha256':report['actorSha256'],'materialReportSha256':report['materialReportSha256'],'nativeReportSha256':hashlib.sha256(native.read_bytes()).hexdigest(),'actorJointNames':g.a.names,'defaultJointPos':g.a.default.tolist(),'actionScale':g.a.scale.tolist(),'physicsDt':e.dt,'actorControlPeriod':.02,'episodeSeconds':3.,'seed':report['seed'],'nominal':nominal,'cases':cases,'scope':'Actual measured side-on moving-grip cold states and incoming feeds only. Actual solver and actor must run independently.'};(out/'g1-side-on-badminton.json').write_text(json.dumps(contract,indent=2)+'\n');print(contract['modelSha256'],len(cases),flush=True)
if __name__=='__main__':main()
