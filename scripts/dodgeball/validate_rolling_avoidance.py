"""Simulation-only benign foam dodgeball footwork curriculum.

A soft recreational foam ball rolls along a premarked court lane at a fixed,
low practice speed. A voluntary cue selects the already qualified Unitree
left strafe then learned stand. Matched neutral-control trial uses the same
initial state and same passive ball. No targeting, thrower, aiming, pursuit,
strike, real hardware, state teleport, weld, attachment or external force.

Only actual solver contacts and safe body recovery count. This is a lane-clear
practice drill and an attributed learned locomotion baseline, not a complete
dodgeball game, learned dodgeball policy, catch or opponent attack.
"""
from pathlib import Path
import json, hashlib, xml.etree.ElementTree as ET
import numpy as np
import mujoco as mj
import sys
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts'))
import validate_g1_official_velocity as teacher

OUT=ROOT/'.cache/g1-dodgeball-defense'
OUT.mkdir(parents=True,exist_ok=True)
SOURCE=ROOT/'public/policies/unitree-g1/physics.xml'
RADIUS=.0889 # 7 inch diameter, official foam training ball
MASS=.140   # 140 g ±6 g, official Dodgeball Canada equipment
DT=.005
CTRL_DT=.02
def make_world():
    root=ET.parse(SOURCE).getroot()
    assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()==teacher.cfg['modelSha256']
    assert float(root.find('option').get('timestep'))==DT
    ball=ET.SubElement(root.find('worldbody'),'body',{'name':'foam_practice_ball','pos':'1.50 0 .0889'})
    ET.SubElement(ball,'freejoint',{'name':'foam_ball_free'})
    ET.SubElement(ball,'geom',{'name':'foam_ball','type':'sphere','size':str(RADIUS),'mass':str(MASS),
        'rgba':'.98 .64 .12 1','contype':'1','conaffinity':'1','condim':'3','friction':'.7 .008 .0002',
        'solref':'.035 .65','solimp':'.8 .95 .001'})
    # The rigid-sphere compliant-contact proxy approximates a soft foam ball;
    # no certified material stiffness or foam deformation is claimed.
    key=root.find('keyframe/key')
    key.set('qpos',key.get('qpos')+' 1.50 0 .0889 1 0 0 0')
    xml=ET.tostring(root,encoding='unicode')
    model=mj.MjModel.from_xml_string(xml)
    assert (model.nq,model.nv,model.nu,model.neq)==(43,41,29,0)
    assert model.opt.timestep==DT and np.allclose(model.opt.gravity,[0,0,-9.81])
    return model,xml

m,xml=make_world()
d=mj.MjData(m)
floor=m.geom('floor').id
ball=m.geom('foam_ball').id
ball_body=m.body('foam_practice_ball').id
assert m.body_mass[ball_body]==MASS and m.geom_size[ball,0]==RADIUS
joint_names=teacher.policy_names
qadr=np.array([m.joint(n).qposadr[0] for n in joint_names])
vadr=np.array([m.joint(n).dofadr[0] for n in joint_names])
trn=np.array([joint_names.index(m.joint(int(m.actuator_trnid[i,0])).name) for i in range(m.nu)])
assert np.array_equal(qadr,teacher.qadr) and np.array_equal(vadr,teacher.vadr) and np.array_equal(trn,teacher.trn)
assert np.array_equal(m.actuator_gainprm,teacher.m.actuator_gainprm)
assert np.array_equal(m.actuator_biasprm,teacher.m.actuator_biasprm)
assert np.array_equal(m.actuator_forcerange,teacher.m.actuator_forcerange)
footids=[[m.geom(f'{s}_foot{i}_collision').id for i in range(1,8)] for s in ['left','right']]
qball=m.joint('foam_ball_free').qposadr[0]
vball=m.joint('foam_ball_free').dofadr[0]
assert (qball,vball)==(36,35)

def reset(case):
    mj.mj_resetDataKeyframe(m,d,0)
    # Explicit initial passive scenario only. No ball state edits afterwards.
    if case.get('parked',False):
        d.qpos[qball:qball+3]=[3.0,2.5,RADIUS]
    else:
        d.qpos[qball:qball+3]=[case['startX'],case['laneY'],RADIUS]
        d.qvel[vball:vball+3]=[-case['rollSpeed'],0,0]
        d.qvel[vball+3:vball+6]=[0,-case['rollSpeed']/RADIUS,0]
    # Small independent initial-state perturbation, only at scenario reset.
    if case.get('initialYaw'):
        yaw=case['initialYaw'];d.qpos[3:7]=[np.cos(yaw/2),0,0,np.sin(yaw/2)]
    if case.get('leftKnee'):
        d.qpos[qadr[joint_names.index('left_knee_joint')]] += case['leftKnee']
    mj.mj_forward(m,d)
def contacts():
    feet=[False,False];ball_floor=False;body_names=set()
    for c in d.contact[:d.ncon]:
        g=c.geom1 if c.geom2==floor else c.geom2 if c.geom1==floor else -1
        for i,ids in enumerate(footids):
            if g in ids:feet[i]=True
        if ball in (c.geom1,c.geom2):
            other=c.geom2 if c.geom1==ball else c.geom1
            if other==floor:ball_floor=True
            else:
                name=m.geom(other).name
                if m.geom_bodyid[other]>0 and m.geom_bodyid[other]!=ball_body:body_names.add(name)
    return feet,ball_floor,body_names
def rollout(case,voluntary):
    reset(case)
    first=d.qpos[:3].copy();ball_start=d.qpos[qball:qball+3].copy()
    last=np.zeros(29,np.float32);phase=0.;tilt=0.;minz=1.;force=0.
    body_ticks=0;floor_ticks=0;cross_lane=False;swings=[0,0];prior=[False,False]
    hit_names=set();first_hit=None
    trace=[]
    # Same fixed practice cue, independent of ball trajectory or player position.
    # This validates the motion skill, not a learned dodgeball perception model.
    for k in range(250):
        seconds=k*CTRL_DT
        cmd=np.array([0,.4,0] if voluntary and .20<=seconds<2.65 else [0,0,0],np.float32)
        R=np.zeros(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3)
        phase=(phase+.02/.6)%1
        gp=[0,0] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
        obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[qadr]-teacher.default,d.qvel[vadr],last]).astype(np.float32)
        last=teacher.policy(obs.reshape(1,98))
        d.ctrl[:]=(teacher.default+teacher.scale*last)[trn]
        for _ in range(4):
            mj.mj_step(m,d)
            force=max(force,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
            feet,on_floor,body_contacts=contacts()
            floor_ticks+=int(on_floor)
            if body_contacts:
                body_ticks+=1;hit_names.update(body_contacts)
                if first_hit is None:first_hit=float(d.time)
            cross_lane |= bool(d.qpos[qball]<-.25)
        feet,_,_=contacts()
        for i in range(2):
            if prior[i] and not feet[i] and feet[1-i]:swings[i]+=1
        prior=feet
        tilt=max(tilt,float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))))
        minz=min(minz,float(d.qpos[2]))
        trace.append({'time':float(d.time),'root':d.qpos[:3].tolist(),'ball':d.qpos[qball:qball+3].tolist(),'feet':feet})
        if not np.isfinite(d.qpos).all() or d.qpos[2]<.65 or tilt>.2:break
    feet,_,_=contacts()
    return {'scenario':case,'voluntaryCue':voluntary,'time':float(d.time),'rootDisplacement':(d.qpos[:3]-first).tolist(),
        'ballDisplacement':(d.qpos[qball:qball+3]-ball_start).tolist(),'ballFloorContactTicks':floor_ticks,
        'ballRobotContactTicks':body_ticks,'ballRobotContactGeoms':sorted(hit_names),'firstBallRobotContactTime':first_hit,
        'ballCrossedPassiveLane':bool(cross_lane),'supportedSwingCounts':swings,'finalFootContacts':feet,
        'minHeight':minz,'peakTilt':tilt,'forceRatio':force,'finalRootSpeed':float(np.linalg.norm(d.qvel[:2]))},trace

def safe(result):
    return (result['time']>=4.999 and result['minHeight']>.72 and result['peakTilt']<.18 and
        result['forceRatio']<=1.000001 and all(result['finalFootContacts']) and result['finalRootSpeed']<.05)

def main():
    (OUT/'foam-dodgeball-defense.xml').write_text(xml)
    # Controlled variations of the passive lane initial state; no optimization
    # to hit a body, no targeting logic. Fixed lane in a gym.
    cases=[dict(startX=x,laneY=y,rollSpeed=v) for x,y,v in [
        (1.5,0,.8),(1.3,0,.75),(1.65,0,.85),(1.45,.045,.8),
        (1.45,-.045,.8),(1.7,.035,.9),(1.35,-.035,.73),(1.55,.015,.85)]]
    rows=[]
    for idx,case in enumerate(cases):
        base,base_trace=rollout(case,False)
        move,move_trace=rollout(case,True)
        comparison=base['ballRobotContactTicks']>0
        pass_defense=bool(safe(move) and move['ballRobotContactTicks']==0 and move['ballCrossedPassiveLane'] and move['rootDisplacement'][1]>.25 and min(move['supportedSwingCounts'])>=1)
        row={'case':idx,'matchedNeutralContact':comparison,'defensivePass':pass_defense,'neutral':base,'voluntary':move}
        rows.append(row)
        print(json.dumps(row),flush=True)
        if idx==0:
            (OUT/'nominal-neutral-trace.json').write_text(json.dumps(base_trace))
            (OUT/'nominal-voluntary-trace.json').write_text(json.dumps(move_trace))
    # Independent reset perturbations at the same benign passive lane.
    perturbations=[dict(startX=1.5,laneY=.025,rollSpeed=.8,initialYaw=.005),
                   dict(startX=1.5,laneY=.025,rollSpeed=.8,initialYaw=-.005),
                   dict(startX=1.5,laneY=.025,rollSpeed=.8,leftKnee=.001),
                   dict(startX=1.5,laneY=.025,rollSpeed=.8,leftKnee=-.001)]
    stability=[]
    for case in perturbations:
        val,_=rollout(case,True)
        passed=bool(safe(val) and val['ballRobotContactTicks']==0 and val['ballCrossedPassiveLane'] and val['rootDisplacement'][1]>.25 and min(val['supportedSwingCounts'])>=1)
        stability.append({'passed':passed,'voluntary':val})
    # A parked practice ball is outside the player lane. Compare every qpos
    # of the actual official trajectory to the original no-ball world.
    _,bare=teacher.eval_cmd([0,.4,0],5)
    # A separate exact-command rollout (5s left strafe) for parity.
    reset({'parked':True})
    last=np.zeros(29,np.float32);phase=0.;diff=0.
    for k,sample in enumerate(bare):
        cmd=np.array([0,.4,0],np.float32)
        R=np.zeros(9);mj.mju_quat2Mat(R,d.qpos[3:7]);R=R.reshape(3,3)
        phase=(phase+.02/.6)%1
        gp=[np.sin(2*np.pi*phase),np.cos(2*np.pi*phase)]
        obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[qadr]-teacher.default,d.qvel[vadr],last]).astype(np.float32)
        last=teacher.policy(obs.reshape(1,98));d.ctrl[:]=(teacher.default+teacher.scale*last)[trn]
        for _ in range(4):mj.mj_step(m,d)
        diff=max(diff,float(np.max(np.abs(d.qpos[:36]-sample['qpos']))))
    # Independent passive drop far outside the lane. Measure the contact
    # proxy's effective rebound; no claim of an official foam bounce spec.
    reset({'parked':True})
    d.qpos[qball+2]=.5
    mj.mj_forward(m,d)
    impact=False;rebound=0.;before=0.;after=0.
    for _ in range(300):
        vz=float(d.qvel[vball+2]);mj.mj_step(m,d)
        _,floor_contact,_=contacts()
        if not impact and floor_contact:
            impact=True;before=vz
        if impact:
            rebound=max(rebound,float(d.qpos[qball+2]));after=max(after,float(d.qvel[vball+2]))
            if after>0 and d.qvel[vball+2]<0 and rebound>RADIUS+.001:break
    bounce={'dropCenterHeightM':.5,'firstContact':impact,'peakReboundCenterHeightM':rebound,'impactVerticalSpeedMps':before,'peakReboundVerticalSpeedMps':after,'effectiveVelocityRatio':after/abs(before) if before else None}
    (OUT/'foam-dodgeball-avoidance-report.json').write_text(json.dumps({'physicsSha256' :hashlib.sha256(xml.encode()).hexdigest(),
        'sourcePhysicsSha256':teacher.cfg['modelSha256'],'officialCheckpointSha256':teacher.cfg['onnxSha256'],
        'ballRadiusM':RADIUS,'ballMassKg':MASS,'cases':rows,'passCount':sum(r['defensivePass'] for r in rows),
        'matchedNeutralContactCount':sum(r['matchedNeutralContact'] for r in rows),'perturbedTrials':stability,'parkedBallQposMaxDifferenceMOrRad':diff,'isolatedDrop':bounce},indent=2))
    print('DEFENSE PASS',sum(r['defensivePass'] for r in rows),'/',len(rows),
        'neutral contacts',sum(r['matchedNeutralContact'] for r in rows),'perturbed',sum(x['passed'] for x in stability),'/',len(stability),'parked parity',diff,'bounce',bounce,flush=True)
if __name__=='__main__':main()
