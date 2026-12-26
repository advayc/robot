"""Native physical stationary hold under common frozen reset disturbances.
No in-trial state writes other than the original controller's actuator commands.
Exact source model/checkpoint hashes and actual physical failures are retained.
"""
from __future__ import annotations
import argparse, hashlib, json, math, platform, time
from pathlib import Path
import mujoco as mj
import numpy as np
import onnx
from onnx.reference import ReferenceEvaluator

ROOT=Path(__file__).resolve().parents[2]
CONFIG=ROOT/'reports/embodiment-benchmark/config.json'

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def read_checked(path,expected):
    p=ROOT/path
    if sha(p)!=expected:raise ValueError(f'Asset fingerprint mismatch: {path}')
    return p

def tilt(q):return float(2*np.arcsin(min(1.,np.hypot(q[4],q[5]))))

def prepare_controller(spec):
    cfg=json.loads(read_checked(spec['manifest'],spec['manifestSha256']).read_text())
    m=mj.MjModel.from_xml_path(str(read_checked(spec['model'],spec['modelSha256'])))
    assert m.neq==0 and m.nq==m.nv+1 and m.nu==m.nv-6
    assert abs(float(m.opt.gravity[2])+9.81)<1e-8
    dt=float(m.opt.timestep)
    floor=m.geom('floor').id;groups=[[m.geom(n).id for n in g] for g in spec['footGroups']];assert floor>=0 and all(i>=0 for g in groups for i in g)
    if spec['kind']=='go2':
        assert cfg['xmlSha256']==spec['modelSha256'] and m.nu==12
        assert cfg['jointNames']==[m.joint(int(i)).name for i in m.actuator_trnid[:,0]]
        qidx=np.asarray(cfg['qposIndices']);vidx=np.asarray(cfg['dofIndices']);low=np.asarray(cfg['torqueMin']);high=np.asarray(cfg['torqueMax']);home=np.asarray(cfg['home']);kp=np.asarray(cfg['kp']);kd=np.asarray(cfg['kd']);steps=1
        def infer(d,history,seconds):return np.clip(kp*(home-d.qpos[qidx])-kd*d.qvel[vidx],low,high)
    else:
        ref=ReferenceEvaluator(onnx.load(read_checked(spec['onnx'],spec['onnxSha256'])))
        assert cfg['onnxSha256']==spec['onnxSha256'] and cfg['modelSha256']==spec['modelSha256']
        if spec['kind']=='g1':
            assert (m.nq,m.nv,m.nu)==(36,35,29) and cfg['obsDim']==98 and np.all(m.actuator_forcelimited)
            steps=round(cfg['policyDt']/dt);names=cfg['jointNames'];qidx=np.array([m.joint(n).qposadr[0] for n in names]);vidx=np.array([m.joint(n).dofadr[0] for n in names]);order=np.array([names.index(m.joint(int(i)).name) for i in m.actuator_trnid[:,0]]);default=np.asarray(cfg['defaultJointPos'],np.float32);scale=np.asarray(cfg['actionScale'],np.float32)
            def infer(d,h,seconds):
                mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[3:7]);obs=np.r_[d.qvel[3:6],mat.reshape(3,3).T@np.array([0.,0.,-1.]),np.zeros(5),d.qpos[qidx]-default,d.qvel[vidx],h['last']].astype(np.float32)
                a=ref.run(None,{'obs':obs.reshape(1,98)})[0];assert a.shape==(1,29) and np.isfinite(a).all();h['last']=a[0].copy();return (default+scale*a[0])[order]
        else:
            assert cfg['robot'] in ('spot','quad') and 'stand' in cfg['supportedSkills'] and cfg['validation']['qualified']
            assert (m.nq,m.nv,m.nu)==tuple(cfg[k] for k in ('nq','nv','nu'));assert cfg['jointNames']==[m.joint(int(i)).name for i in m.actuator_trnid[:,0]]
            steps=cfg['controlIntervalSteps'];qidx=np.asarray(cfg['qposIndices']);vidx=np.asarray(cfg['dofIndices']);neutral=np.asarray(cfg['neutralControls']);scale=np.asarray(cfg['actionScales']);low=np.asarray(cfg['controlMin']);high=np.asarray(cfg['controlMax']);nh=cfg['neutralHeight'];sp=cfg['speedScale'];period=cfg['period']
            np.testing.assert_allclose(m.actuator_ctrlrange[:,0],low,atol=1e-5);np.testing.assert_allclose(m.actuator_ctrlrange[:,1],high,atol=1e-5)
            def infer(d,h,seconds):
                z,w,x,y,k=d.qpos[2:7];yaw=math.atan2(2*(w*k+x*y),1-2*(y*y+k*k));c,s=math.cos(yaw),math.sin(yaw);v=d.qvel;ph=2*math.pi*seconds/period
                obs=np.r_[(z-nh)/nh,2*(w*y-x*k),-2*(y*k+w*x),-1+2*(x*x+y*y),(c*v[0]+s*v[1])/sp,(-s*v[0]+c*v[1])/sp,v[2]/sp,v[3:6]/3,(d.qpos[qidx]-neutral)/scale,v[vidx]/10,np.zeros(3),math.sin(ph),math.cos(ph)].astype(np.float32);obs=np.clip(obs,-10,10)
                a=ref.run(None,{'observation':obs.reshape(1,cfg['observationSize'])})[0];assert a.shape==(1,m.nu) and np.isfinite(a).all() and np.all(a[0]>=low-1e-5) and np.all(a[0]<=high+1e-5);return np.clip(a[0],low,high).astype(np.float32)
    assert steps>=1 and abs(dt*(steps*round(2/(dt*steps)))-2)<1e-8
    return m,infer,steps,floor,groups

def ground(m,d,floor,groups):
    feet=set();other=False
    for c in d.contact:
        if c.dist>0:continue
        g=c.geom1 if c.geom2==floor else c.geom2 if c.geom1==floor else -1
        if g<0:continue
        match=[i for i,grp in enumerate(groups) if g in grp]
        if match:feet.update(match)
        else:other=True
    return len(feet)/len(groups),other

def fraction(vals,ranges,limited):
    use=np.asarray(limited,dtype=bool)
    if not use.any():return None
    norm=np.maximum(np.abs(ranges[use,0]),np.abs(ranges[use,1]));return float(np.max(np.abs(vals[use])/norm))

def evaluate(spec,bank,model):
    m,infer,steps,floor,groups=model;dt=float(m.opt.timestep);period=dt*steps;gate=bank['gate'];rows=[]
    for item in bank['scenarios']:
        d=mj.MjData(m);history={'last':np.zeros(29,np.float32)};t0=time.perf_counter();elapsed=0.
        if m.nkey:mj.mj_resetDataKeyframe(m,d,0)
        else:mj.mj_resetData(m,d)
        for _ in range(spec['passiveWarmupTicks']):mj.mj_step(m,d)
        prep_ticks=round(bank['activePreparationSeconds']/dt)
        for k in range(prep_ticks):
            if k%steps==0:d.ctrl[:]=infer(d,history,elapsed)
            mj.mj_step(m,d);elapsed+=dt
        prepWall=time.perf_counter()-t0;prepared=d.qpos.copy();prep_support,_=ground(m,d,floor,groups);prep_speed=float(np.linalg.norm(d.qvel[:3]));prep_tilt=tilt(d.qpos);prep_valid=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and prep_tilt<=gate['preparationMaxTiltRad'] and prep_speed<=gate['preparationMaxRootSpeedMps'] and prep_support>=gate['preparationMinSupportFraction'] and not d.warning.number.any() and prepared[2]>0)
        # The perturbation is the declared trial reset input, not a force or
        # later state correction. All original settled action history remains.
        d.qvel[:2]+=item['deltaVxyMps'];d.qvel[5]+=item['deltaYawRadps'];mj.mj_forward(m,d);start_v=d.qvel[:6].tolist();start_time=float(d.time);start_pos=d.qpos[:3].copy();height=float(start_pos[2]);trial_ticks=round(bank['trialSeconds']/dt);window_ticks=round(bank['finalSupportWindowSeconds']/dt);sample_ticks=round(bank['sampleSeconds']/dt)
        min_h=height;peak=tilt(d.qpos);support_window=[];other_ground=False;force=None;control=None;warnings=False;trace=[];healthy=True;controller_updates=0;t1=time.perf_counter();completed=0
        for k in range(trial_ticks):
            if k%steps==0:d.ctrl[:]=infer(d,history,elapsed);controller_updates+=1
            before=d.time;mj.mj_step(m,d);elapsed+=dt;completed+=1
            if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or abs(float(d.time-before)-dt)>1e-7:healthy=False;break
            min_h=min(min_h,float(d.qpos[2]));peak=max(peak,tilt(d.qpos));sf,other=ground(m,d,floor,groups);other_ground|=other
            fo=fraction(d.actuator_force,m.actuator_forcerange,m.actuator_forcelimited);co=fraction(d.ctrl,m.actuator_ctrlrange,m.actuator_ctrllimited)
            if fo is not None:force=max(force or 0.,fo)
            if co is not None:control=max(control or 0.,co)
            if k>=trial_ticks-window_ticks:support_window.append(sf)
            if (k+1)%sample_ticks==0:trace.append(dict(t=(k+1)*dt,rootM=d.qpos[:3].tolist(),tiltRad=tilt(d.qpos),supportFraction=sf))
        wall=time.perf_counter()-t1;warnings=bool(d.warning.number.any());final_support,_=ground(m,d,floor,groups);window=float(np.mean(support_window)) if support_window else 0.;final_speed=float(np.linalg.norm(d.qvel[:3]));yaw_rate=abs(float(d.qvel[5]));ratio=float(d.qpos[2]/height);min_ratio=float(min_h/height)
        criteria=dict(prepared=prep_valid,completed=healthy and completed==trial_ticks,finite=bool(np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all()),time=abs(float(d.time)-start_time-bank['trialSeconds'])<1e-7,minimumHeight=min_ratio>=gate['minHeightRatio'],tilt=peak<=gate['peakTiltRad'],finalHeight=gate['finalHeightRatioMin']<=ratio<=gate['finalHeightRatioMax'],finalSpeed=final_speed<=gate['finalRootSpeedMps'],finalYaw=yaw_rate<=gate['finalYawRateRadps'],finalSupport=final_support>=gate['minFinalSupportFraction'],windowSupport=window>=gate['minWindowSupportFraction'],ground=not other_ground,warnings=not warnings,sourceBounds=(force is None or force<=gate['forceControlFractionMax']) and (control is None or control<=gate['forceControlFractionMax']))
        result=dict(id=item['id'],qualified=all(criteria.values()),criteria=criteria,preparedHeightM=height,preparedTiltRad=prep_tilt,preparedRootSpeedMps=prep_speed,preparedSupportFraction=prep_support,initialRootPositionM=start_pos.tolist(),initialRootVelocity=start_v,rootDisplacementM=(d.qpos[:3]-start_pos).tolist(),minHeightRatio=min_ratio,peakTiltRad=peak,finalHeightRatio=ratio,finalRootSpeedMps=final_speed,finalYawRateRadps=yaw_rate,finalSupportFraction=final_support,windowSupportFraction=window,anyNonFootGroundContact=other_ground,warning=warnings,maxForceFraction=force,maxControlFraction=control,physicsTicks=completed,controlUpdates=controller_updates,simulatedSeconds=float(d.time-start_time),preparationWallSeconds=prepWall,trialWallSeconds=wall,trace=trace);rows.append(result);print(spec['id'],item['id'],result['qualified'],[k for k,v in criteria.items() if not v],flush=True)
    return dict(id=spec['id'],modelSha256=spec['modelSha256'],manifestSha256=spec['manifestSha256'],onnxSha256=spec.get('onnxSha256'),physicsDt=dt,controlDt=period,modelMassKg=float(np.sum(m.body_mass)),footGroups=len(groups),forceLimitedActuators=int(np.sum(m.actuator_forcelimited)),controlLimitedActuators=int(np.sum(m.actuator_ctrllimited)),cases=rows,qualified=sum(x['qualified'] for x in rows),trials=len(rows),timing=dict(physicalSeconds=sum(x['simulatedSeconds'] for x in rows),trialWallSeconds=sum(x['trialWallSeconds'] for x in rows),preparationWallSeconds=sum(x['preparationWallSeconds'] for x in rows)))

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--config',type=Path,default=CONFIG);p.add_argument('--out',type=Path,required=True);a=p.parse_args();bank=json.loads(a.config.read_text());assert bank['releaseEligible'] is False and len(bank['scenarios'])==13 and bank['seed']==20270119
    rows=[evaluate(s,bank,prepare_controller(s)) for s in bank['models']];report=dict(schemaVersion=1,kind='native-embodiment-recovery-benchmark',configSha256=sha(a.config),runtime=dict(engine=mj.mj_versionString(),inference='ONNX ReferenceEvaluator CPU; Go2 direct source PD',python=platform.python_version(),numpy=np.__version__,onnx=onnx.__version__,platform=platform.platform(),renderer=False),releaseEligible=False,models=rows);a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print([(x['id'],x['qualified'],x['trials']) for x in rows],flush=True)
if __name__=='__main__':main()
