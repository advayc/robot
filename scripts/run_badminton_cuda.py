"""Run the bounded no-fetch anchored readiness task in an extracted bundle."""
from __future__ import annotations
import argparse,hashlib,json,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',required=True);p.add_argument('--updates',type=int,default=64)
    p.add_argument('--envs',type=int,default=4);p.add_argument('--eval-trials',type=int,default=16)
    a=p.parse_args()
    if not 24<=a.updates<=128 or not 2<=a.envs<=8 or not 12<=a.eval_trials<=24:
        raise ValueError('Explicit bounded CUDA work budget')
    manifest=json.loads((ROOT/'SOURCE_MANIFEST.json').read_text())
    for item in manifest['files']:
        path=(ROOT/item['path']).resolve()
        if ROOT not in path.parents or hashlib.sha256(path.read_bytes()).hexdigest()!=item['sha256']:
            raise ValueError('Source bundle integrity check failed: '+item['path'])
    import torch,mujoco,onnx
    if not torch.cuda.is_available():raise RuntimeError('Actual CUDA runtime required, no silent CPU fallback')
    if mujoco.__version__!='4.2.0':raise ValueError('Exact MuJoCo 4.2.0 runtime required')
    print('DEVICE',torch.__version__,torch.version.cuda,torch.cuda.get_device_name(0),'MUJOCO',mujoco.__version__,flush=True)
    report=ROOT/'reports/sports/badminton-learning'
    cmd=[sys.executable,'-m','training.humanoid_badminton.train_official_ppo',
         '--assets',str(ROOT/'public/policies/unitree-g1'),'--baseline-report',str(report/'official-tool-footwork.json'),
         '--previous-report',str(report/'distilled-ready-f020.json'),'--previous-checkpoint',str(report/'checkpoints/qualified-distilled-ready-f020.npz'),
         '--previous-functional-report',str(report/'ready-functional-f020.json'),'--previous-teacher-report',str(report/'ready-teacher-f020.json'),
         '--anchored','--output',str(Path(a.output).resolve()),'--device','cuda','--ready-fraction','.30',
         '--envs',str(a.envs),'--horizon','64','--updates',str(a.updates),'--eval-trials',str(a.eval_trials),
         '--seed','196831','--policy-seed','471913','--eval-seed','2158091']
    subprocess.check_call(cmd,cwd=ROOT)
    report=json.loads((Path(a.output)/'ready-ppo-report.json').read_text())
    proof=report['gpuProof']
    if report['device']!='cuda' or not proof['allOptimizedParametersOnCUDA'] or not proof['adamMomentsOnCUDA'] or proof['optimizerCUDAEventMilliseconds']<=0:
        raise RuntimeError('No real GPU optimizer proof')
    if report['realPolicySteps']!=a.envs*64*a.updates or len(report['evalTrials'])!=a.eval_trials or len(report['pairedAnchorBaseline'])!=a.eval_trials:
        raise RuntimeError('Incomplete actual physics/evaluation report')
    print('MEASURED RESULT',json.dumps({'qualifiedNative':report['qualifiedNative'],'qualifiedTrials':report['qualifiedTrials'],'pairedAnchorQualifiedTrials':report['pairedAnchorQualifiedTrials'],'evalTrials':a.eval_trials,'gpuProof':proof},indent=2),flush=True)
if __name__=='__main__':main()
