"""Read-only actual actor/control traces to diagnose native-versus-WASM drift.
No reference trajectory is fed to the solver; trace is recorded independently.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np,mujoco as mj
from .physics import PaddleGrip
from .return_env import TableReturn

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--paddle-material',required=True);p.add_argument('--contract',required=True);p.add_argument('--output',required=True);a=p.parse_args()
 c=json.loads(Path(a.contract).read_text());g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);e=TableReturn(g,a.material,a.paddle_material);assert hashlib.sha256(e.xml.encode()).hexdigest()==c['modelSha256'];s=c['initialMeasuredMovingGripState'];state={**s,'qpos':np.asarray(s['qpos']),'qvel':np.asarray(s['qvel']),'ctrl':np.asarray(s['ctrl']),'prior':np.asarray(s['prior'],np.float32)};old=e._drive;rows=[]
 def capture(phase,prior,fingers,t,params,*extra):
  d=e.d;R=np.empty(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3);obs=np.r_[d.qvel[3:6],R.T@np.array([0,0,-1]),np.zeros(5),d.qpos[e.q]-g.a.default,d.qvel[e.v],prior].astype(np.float32);q=d.qpos.copy();v=d.qvel.copy();result=old(phase,prior,fingers,t,params,*extra);rows.append({'t':t,'obs':obs.tolist(),'rawActor':result[1].tolist(),'qpos':q.tolist(),'qvel':v.tolist(),'ctrl':d.ctrl.tolist()});return result
 e._drive=capture;res=e.trial(state,c['coldFeed'],c['motorParams']);Path(a.output).write_text(json.dumps({'legalReturn':res['legalReturn'],'controls':rows},indent=2)+'\n');print(res['legalReturn'],len(rows),flush=True)
if __name__=='__main__':main()
