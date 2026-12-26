"""Stronger functional readiness check of an existing native numeric checkpoint.

Uses extra actual racket position/height and max-joint-error measurements in
fresh holdouts. A mean joint error alone is not sufficient for useful
racket reach, especially as the target rises. No model retraining here.
"""
from __future__ import annotations
import argparse,json,hashlib
from pathlib import Path
import numpy as np
from .official_residual_env import OfficialResidualEnv,DEFAULT_ASSETS
from .train_official_ppo import build_network

def main():
    p=argparse.ArgumentParser();p.add_argument('--assets',default=str(DEFAULT_ASSETS));p.add_argument('--report',required=True);p.add_argument('--teacher-report',required=True);p.add_argument('--checkpoint',required=True);p.add_argument('--output',required=True)
    p.add_argument('--seed',type=int,default=651823);p.add_argument('--trials',type=int,default=12);a=p.parse_args()
    info=json.loads(Path(a.report).read_text());path=Path(a.checkpoint)
    teacher_path=Path(a.teacher_report);teacher=json.loads(teacher_path.read_text())
    if hashlib.sha256(teacher_path.read_bytes()).hexdigest()!=info['teacherReportSha256']:raise ValueError('Exact teacher action-mask contract required')
    balance=teacher['selectedCounterbalance']
    if not info.get('qualifiedNative') or hashlib.sha256(path.read_bytes()).hexdigest()!=info['checkpointSha256']:raise ValueError('Exact qualified native checkpoint only')
    if not 8<=a.trials<=40 or a.seed in (info.get('dataSeed'),info.get('evaluationSeed')):raise ValueError('Fresh bounded diagnostics required')
    import torch
    net=build_network(torch);arr=np.load(path,allow_pickle=False)
    net.load_state_dict({k:torch.tensor(arr[k]) for k in net.state_dict()});net.eval()
    frac=info['readyFraction'];e=OfficialResidualEnv(a.assets,stage='ready',ready_fraction=frac)
    if hashlib.sha256(e.xml.encode()).hexdigest()!=info['modifiedSportsModelSha256']:raise ValueError('Physical model hash changed')
    rows=[];rng=np.random.default_rng(a.seed)
    for seed in rng.integers(2**31,size=a.trials).tolist():
        o,_=e.reset(seed=seed)
        for _ in range(400):
            ac=np.zeros(29)
            if e.data.time>=5.5:
                with torch.no_grad():pred=torch.tanh(net(torch.tensor(o[None]))[0])[0].numpy()
                ac[e.right]=pred[e.right]
                if balance>0:ac[e.left]=pred[e.left]
            o,r,term,trunc,m=e.step(ac)
            if term or trunc:break
        original=bool(m['valid'] and not m['fell'] and not m['outside'] and m['recovered'] and m['time']>=7.99 and m['arm_mean_absolute_error_rad']<=max(.06,min(.15,.6*frac)) and m['target_distance_m']<=.30 and abs(m['heading_rad'])<=.35)
        functional=bool(original and m['arm_max_absolute_error_rad']<=.35 and m['racket_pose_error_m'] is not None and m['racket_pose_error_m']<=.24 and m['racket_z']>=m['racket_goal_z']-.15)
        rows.append({'seed':seed,'originalQualified':original,'functionalQualified':functional,'result':m})
        print(seed,original,functional,m['racket_z'],m['racket_goal_z'],m['racket_pose_error_m'],m['arm_max_absolute_error_rad'],flush=True)
    r={'readyFraction':frac,'checkpointSha256':info['checkpointSha256'],'modifiedSportsModelSha256':info['modifiedSportsModelSha256'],'seed':a.seed,'counterbalance':balance,'teacherReportSha256':info['teacherReportSha256'],'trials':rows,
       'originalQualified':sum(v['originalQualified'] for v in rows),'functionalQualified':sum(v['functionalQualified'] for v in rows),'scope':'Fresh native physical reach diagnostics, no retraining or browser claim'}
    Path(a.output).write_text(json.dumps(r,indent=2)+'\n');print('FINAL',r['originalQualified'],r['functionalQualified'],len(rows))
if __name__=='__main__':main()
