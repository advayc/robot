"""Native physical MuJoCo plus the exact same ONNX Runtime WASM actor backend.
Every inference is made from live native observations via a local worker; no
recorded controls are replayed. Isolates backend inference vs physics drift.
"""
from __future__ import annotations
import argparse,hashlib,json,subprocess
from pathlib import Path
import numpy as np
from .physics import PaddleGrip
from .return_env import TableReturn

class SameActor:
    def __init__(self,source,actor_path):
        self.__dict__.update(source.__dict__);self.worker=subprocess.Popen(['node','scripts/table_actor_onnx_worker.mjs',actor_path],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    def __call__(self,obs):
        self.worker.stdin.write(json.dumps(np.asarray(obs,dtype=np.float32).tolist())+'\n');self.worker.stdin.flush();line=self.worker.stdout.readline()
        if not line:raise RuntimeError('ONNX worker exited')
        out=json.loads(line)
        if not isinstance(out,list) or len(out)!=29:raise RuntimeError(f'ONNX worker invalid {out}')
        return np.asarray(out,np.float32)
    def close(self):
        self.worker.stdin.close();self.worker.wait(timeout=20)

def main():
 p=argparse.ArgumentParser();p.add_argument('--articulated-model',required=True);p.add_argument('--articulated-report',required=True);p.add_argument('--assets',required=True);p.add_argument('--material',required=True);p.add_argument('--paddle-material',required=True);p.add_argument('--contract',required=True);p.add_argument('--output',required=True);a=p.parse_args()
 c=json.loads(Path(a.contract).read_text());g=PaddleGrip(a.articulated_model,a.articulated_report,a.assets);old=g.a;g.a=SameActor(old,str(Path(a.assets)/'velocity.onnx'));e=TableReturn(g,a.material,a.paddle_material);assert hashlib.sha256(e.xml.encode()).hexdigest()==c['modelSha256'];s=c['initialMeasuredMovingGripState'];state={**s,'qpos':np.asarray(s['qpos']),'qvel':np.asarray(s['qvel']),'ctrl':np.asarray(s['ctrl']),'prior':np.asarray(s['prior'],np.float32)}
 try:r=e.trial(state,c['coldFeed'],c['motorParams']);Path(a.output).write_text(json.dumps({'backend':'Native MuJoCo physics with live exact ONNX Runtime WASM actor inference worker','result':r},indent=2)+'\n');print(r['legalReturn'],r['outgoingClearanceM'],r['outBounce'],flush=True)
 finally:g.a.close()
if __name__=='__main__':main()
