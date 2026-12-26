"""Original 2ms physical step transfer probe with raised rigid racket.

Uses the separately qualified G1 position-servo step endpoints as a teacher
proposal; new sports-model results are independently measured. This is not
the official learned velocity actor, not a trained gait, and no ball hit.
"""
from __future__ import annotations
import argparse,json,hashlib,math
from pathlib import Path
import numpy as np
import mujoco as mj
from .env import HumanoidBadminton,DT,digest

def mirror(q,names):
    out=[]
    for i,name in enumerate(names):
        other=('right_'+name[5:]) if name.startswith('left_') else ('left_'+name[6:]) if name.startswith('right_') else name
        sign=-1 if any(x in name for x in ('hip_roll','hip_yaw','ankle_roll','shoulder_roll','shoulder_yaw','wrist_roll','wrist_yaw','waist_roll','waist_yaw')) else 1
        out.append(sign*q[names.index(other)])
    return np.array(out)

def run(e,plan,snapshot,side,perturb):
    d=e.data;m=e.model;snapshot={k:(v.copy() if isinstance(v,np.ndarray) else v) for k,v in snapshot.items()}
    # Allowed initial perturbations only. No dynamic state edits.
    snapshot['qpos'][0]+=float(perturb[0]);snapshot['qpos'][1]+=float(perturb[1])
    e.reset(snapshot,(5,2,3),(0,0,-.1))
    names=[mj.mj_id2name(m,mj.mjtObj.mjOBJ_ACTUATOR,i) for i in range(m.nu)]
    if names!=plan['actuatorNames'] or not math.isclose(m.opt.timestep,plan['timestep']):raise ValueError('Original high-gain step actuator ABI mismatch')
    foot=[m.body(f'{s}_ankle_roll_link').id for s in ('left','right')]
    pads=[{m.geom(f'{s}_contact_{i}').id for i in range(4)} for s in ('left','right')]
    swing=1 if side=='right' else 0;stance=1-swing
    start=d.xpos[foot].copy();start_root=d.qpos[:3].copy();pre=d.ctrl.copy()
    lift=0.;stance_slip=0.;root_tilt=0.;minz=d.qpos[2];racket_min=float(d.site_xpos[e.racket,2]);racket_max=racket_min;supported=0;unsupported=0;valid=True;trace=[]
    for stage in plan['stages']:
        target=np.asarray(stage['target'],float)
        if side=='left':target=mirror(target,names)
        # Racket/high arm remains in the actual physical ready stance. These
        # altered source plan controls must be independently qualified.
        target[15:29]=snapshot['ctrl'][15:29]
        e.check_ctrl(target)
        for i in range(stage['steps']):
            t=(i+1)/stage['steps'];blend=t**3*(10-15*t+6*t*t)
            d.ctrl[:]=pre+(target-pre)*blend;e.drag();mj.mj_step(m,d)
            pos=d.xpos[foot]
            h=float(pos[swing,2]-start[swing,2]);lift=max(lift,h)
            if stage['name'] in ('swing-lift','swing-plant'):
                stance_slip=max(stance_slip,float(np.linalg.norm(pos[stance,:2]-start[stance,:2])))
                contact=[False,False]
                for c in d.contact[:d.ncon]:
                    if c.dist>0:continue
                    pair={c.geom1,c.geom2}
                    if e.floor in pair:
                        for k,p in enumerate(pads):
                            if p&pair:contact[k]=True
                if contact[stance] and not contact[swing]:supported+=1
                if not any(contact):unsupported+=1
            root_tilt=max(root_tilt,2*math.acos(min(1,abs(float(d.qpos[3])))))
            minz=min(minz,float(d.qpos[2]));racket_min=min(racket_min,float(d.site_xpos[e.racket,2]));racket_max=max(racket_max,float(d.site_xpos[e.racket,2]))
            if d.qpos[2]<.45 or not np.isfinite(d.qpos).all():valid=False;break
        pre=target;trace.append({'stage':stage['name'],'time':float(d.time),'feet':d.xpos[foot].tolist(),'root':d.qpos[:3].tolist(),'racket':d.site_xpos[e.racket].tolist()})
        if not valid:break
    final=d.xpos[foot].copy();foot_contact=set()
    for c in d.contact[:d.ncon]:
        if c.dist<=0 and e.floor in {c.geom1,c.geom2}:foot_contact.update({c.geom1,c.geom2}&(pads[0]|pads[1]))
    valid=valid and not any(w.number for w in d.warning)
    recovered=bool(valid and d.qpos[2]>=.72 and np.linalg.norm(d.qvel[:6])<.15 and len(foot_contact)>=6)
    advance=float(final[swing,0]-start[swing,0]);disp=d.qpos[:3]-start_root
    qualified=bool(recovered and advance>.035 and lift>.01 and supported>=50 and unsupported==0 and stance_slip<.035 and root_tilt<.30 and racket_min>1.30)
    return {'side':side,'perturb':list(perturb),'qualified':qualified,'valid':valid,'recovered':recovered,'rootDisplacementM':disp.tolist(),'swingAdvanceM':advance,'swingLiftM':lift,'stanceSlipM':stance_slip,'supportedTicks':supported,'noSupportTicks':unsupported,
            'minRootHeightM':minz,'peakRootTiltRad':root_tilt,'racketMinHeightM':racket_min,'racketMaxHeightM':racket_max,'finalFootPads':len(foot_contact),'finalSpeed':float(np.linalg.norm(d.qvel[:6])),'physicalTime':float(d.time),'stageTrace':trace}

def main():
    p=argparse.ArgumentParser();p.add_argument('--plan',required=True);p.add_argument('--original-xml',required=True);p.add_argument('--output',required=True);a=p.parse_args()
    raw=json.loads(Path(a.plan).read_text())
    if hashlib.sha256(Path(a.original_xml).read_bytes()).hexdigest()!=raw['modelSha256']:raise ValueError('Original teacher model source hash mismatch')
    e=HumanoidBadminton();snapshot=e.make_ready();results=[]
    for side in ('right','left'):
        for perturb in ((0.,0.),(.005,-.005),(-.005,.005)):
            r=run(e,raw,snapshot,side,perturb);results.append(r)
            print(side,perturb,r['qualified'],r['recovered'],r['swingAdvanceM'],r['swingLiftM'],r['racketMinHeightM'],r['supportedTicks'],r['stanceSlipM'],flush=True)
    p={'modelSha256':digest(),'sourceStepModelSha256':raw['modelSha256'],'sourcePlanSha256':hashlib.sha256(Path(a.plan).read_bytes()).hexdigest(),
       'scope':'Actual scripted original 2ms G1 single-step with physical high racket pose; no learned gait, no strike or rally, independent altered-model gate','qualified':sum(x['qualified'] for x in results),'cases':results}
    Path(a.output).write_text(json.dumps(p,indent=2)+'\n');print('FINAL',p['qualified'],len(results))
if __name__=='__main__':main()
