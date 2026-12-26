"""Native MuJoCo with live same ONNX-WASM actor over fixed paired holdouts."""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .physics import PaddleGrip
from .return_env import TableReturn
from .diagnose_same_actor import SameActor

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--paddle-material',required=True);p.add_argument('--cases',required=True);p.add_argument('--output',required=True);a=p.parse_args()
 bank=json.loads(Path(a.cases).read_text());g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);g.a=SameActor(g.a,str(Path(a.assets)/'velocity.onnx'));e=TableReturn(g,a.material,a.paddle_material);assert hashlib.sha256(e.xml.encode()).hexdigest()==bank['modelSha256'];rows=[]
 try:
  for c in bank['cases']:
   row={'index':c['index'],'movingGripQualified':c['movingGripQualified']}
   if c['movingGripQualified']:
    s=c['initialMeasuredMovingGripState'];state={**s,'qpos':np.asarray(s['qpos']),'qvel':np.asarray(s['qvel']),'ctrl':np.asarray(s['ctrl']),'prior':np.asarray(s['prior'],np.float32)}
    for mode in ('active','passive'):row[mode]=e.trial(state,c['coldFeed'],c[mode+'Params'])
    print(c['index'],row['active']['legalReturn'],row['passive']['legalReturn'],flush=True)
   rows.append(row);Path(a.output).write_text(json.dumps({'backend':'Native MuJoCo with live pinned ONNX Runtime WASM inference worker','modelSha256':bank['modelSha256'],'caseSeed':bank['seed'],'results':rows},indent=2)+'\n')
 finally:g.a.close()
if __name__=='__main__':main()
