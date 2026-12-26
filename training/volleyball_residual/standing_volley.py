"""Native scaled standing-volley feasibility, not a regulation spike or learned sports actor.

Reset-only passive ball feeder; licensed learned lower-body actor remains live.
The deterministic arm target curriculum is deliberately separate from PPO.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
from xml.etree import ElementTree as ET
import mujoco as mj
import numpy as np
from .model import build, POLICY_DIR, ROOT, DT, RADIUS, MASS, MODEL_SHA, ONNX_SHA
from .teacher import Teacher, Controller

NET_X=.75
NET_TOP=1.
HALF_WIDTH=2.2
CAP=5.
NOMINAL=(-.6,-.25,.12,2.5,.7,1.4)
ACTIVE=(.4,-.6,0.,.08,.25)
FIXED=(0.,0.,0.,.1,.25)
HANDS={'right_hand_collision','right_rubber_hand_contact'}


def scaled_model(policy_dir):
    root=ET.fromstring(build(policy_dir));root.set('model','official_g1_scaled_standing_volley')
    w=root.find('worldbody')
    for name,pos,size in [('net_left','0.75 -2.2 .5','.025 .025 .5'),('net_right','0.75 2.2 .5','.025 .025 .5'),('net_top','0.75 0 .986','.014 2.2 .014'),('net_ball_surface','0.75 0 .788','.008 2.175 .188')]:
        g=w.find(f"geom[@name='{name}']");g.set('pos',pos);g.set('size',size)
    return ET.tostring(root,encoding='unicode')+'\n'


def smooth(x):
    x=float(np.clip(x,0,1));return x*x*(3-2*x)


def right_indices(t):
    return np.array([t.names.index('right_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')])


def drive(t,c,d,right,target,gain=1.):
    _,base,_=c.controls(d,np.zeros(3,np.float32));res=np.zeros(29,np.float32)
    res[right]=np.clip((target-t.default[right])/t.scale[right]-base[right],-CAP,CAP)*gain
    applied=base+res;c.previous=applied.copy();d.ctrl[:]=(t.default+t.scale*applied)[c.trn]


def update_envelope(m,d,stats):
    stats['minHeightM']=min(stats['minHeightM'],float(d.qpos[2]))
    stats['peakTiltRad']=max(stats['peakTiltRad'],float(2*np.arcsin(min(1.,np.hypot(d.qpos[4],d.qpos[5])))))
    stats['peakForceFraction']=max(stats['peakForceFraction'],float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
    return bool(stats['minHeightM']>.65 and stats['peakTiltRad']<.25 and stats['peakForceFraction']<=1.000001 and not d.warning.number.any() and np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all())


def prepare(m,t):
    d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);c=Controller(t,m);right=right_indices(t)
    for _ in range(150):
        c.controls(d,np.zeros(3,np.float32))
        for _ in range(4):mj.mj_step(m,d)
    qstart=d.qpos[c.q[right]].copy();target=qstart.copy();target[[0,1,3]]=[-2.4,-.5,.8]
    stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.)
    for k in range(150):
        drive(t,c,d,right,qstart+(target-qstart)*smooth((k+1)/75))
        for _ in range(4):
            mj.mj_step(m,d)
            if not update_envelope(m,d,stats):raise RuntimeError('Arm preparation failed physical envelope')
    origin=d.geom_xpos[m.geom('right_hand_collision').id].copy()
    report=dict(**stats,target=target.tolist(),actual=d.qpos[c.q[right]].tolist(),handCenterM=origin.tolist(),seconds=6.,normalizedTargetCap=CAP)
    return (d.qpos.copy(),d.qvel.copy(),d.ctrl.copy(),c.previous.copy(),c.phase,origin,target),report


def trial(m,t,prepared,context,motion):
    q,v,u,prior,phase,origin,ready=prepared;sp,el,roll,start,dur=motion
    d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;d.qpos[36:39]=origin+context[:3];d.qpos[39:43]=[1,0,0,0];d.qvel[35:]=[*context[3:],0,0,0];mj.mj_forward(m,d)
    c=Controller(t,m);c.phase=phase;c.previous=prior.copy();right=right_indices(t);ball=m.geom('volleyball').id
    initial_overlap=any(ball in ct.geom and ct.dist<=0 for ct in d.contact)
    first={};last_touch=None;cross=None;floor=None;end_vel=None;previous=d.qpos[36:39].copy();stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.)
    flight=[];samples=[];valid=True
    for tick in range(600):
        if tick%4==0:
            time=tick*DT;aim=ready.copy();aim[[0,1,3]]+=np.array([sp,roll,el])*smooth((time-start)/dur)
            drive(t,c,d,right,aim,1-smooth((time-1.1)/.8))
        mj.mj_step(m,d);step=tick+1;pos=d.qpos[36:39].copy();touch=[]
        for ct in d.contact:
            if ball in ct.geom and ct.dist<=0:
                other=int(ct.geom[0] if ct.geom[1]==ball else ct.geom[1]);name=m.geom(other).name or f'geom-{other}';first.setdefault(name,step);touch.append(name)
                if name in HANDS:last_touch=step;end_vel=d.qvel[35:38].tolist()
                if name=='floor' and floor is None:floor=dict(step=step,positionM=pos.tolist())
        if touch:
            if len(samples)>=5:flight.append(samples)
            samples=[]
        else:samples.append([step*DT,float(d.qvel[37])])
        if cross is None and previous[0]<NET_X<=pos[0]:
            a=(NET_X-previous[0])/(pos[0]-previous[0]);cross=dict(step=step,timeS=(tick+a)*DT,positionM=(previous+a*(pos-previous)).tolist())
        previous=pos
        valid=update_envelope(m,d,stats)
        if not valid:break
    if len(samples)>=5:flight.append(samples)
    hand_first=min((step for name,step in first.items() if name in HANDS),default=None)
    # Net/body contact is excluded before first landing; a clean crossing
    # requires entire ball above the actual top and within post clearance.
    clean=bool(hand_first and cross and floor and last_touch and hand_first<cross['step'] and last_touch<cross['step'] and cross['step']<floor['step'] and cross['positionM'][2]>=NET_TOP+RADIUS and abs(cross['positionM'][1])<=HALF_WIDTH-RADIUS and NET_X+RADIUS<=floor['positionM'][0]<=4.5 and abs(floor['positionM'][1])<=HALF_WIDTH-RADIUS and all(name in HANDS or name=='floor' or step>floor['step'] for name,step in first.items()))
    before=[x for x in flight if hand_first and x[0][0]>(last_touch or 0)*DT and floor and x[-1][0]<floor['step']*DT]
    accel=None if not before else float(np.polyfit(np.asarray(max(before,key=len))[:,0],np.asarray(max(before,key=len))[:,1],1)[0])
    # Support must stay physical; this task does not lift the whole robot.
    recovered=bool(valid and d.qpos[2]>.73 and float(2*np.arcsin(min(1.,np.hypot(d.qpos[4],d.qpos[5]))))<.15 and np.linalg.norm(d.qvel[:3])<.15)
    return dict(context=list(context),motion=list(motion),initialOverlap=initial_overlap,firstContacts=first,lastHandStep=last_touch,lastHandVelocityMps=end_vel,crossing=cross,landing=floor,postHandFreeFlightGravityMps2=accel,**stats,recovered=recovered,valid=valid,cleanPass=bool(clean and recovered and not initial_overlap and accel is not None and abs(accel+9.81)<.02))


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--policy-dir',type=Path,default=POLICY_DIR);p.add_argument('--out',type=Path,default=ROOT/'reports/volleyball/standing');p.add_argument('--holdout',type=int,default=12);a=p.parse_args()
    if not 1<=a.holdout<=64:raise ValueError('Bounded 1–64 holdouts')
    xml=scaled_model(a.policy_dir);m=mj.MjModel.from_xml_string(xml);t=Teacher(a.policy_dir)
    prep,prep_report=prepare(m,t);print('PREP',json.dumps(prep_report),flush=True)
    rng=np.random.default_rng(78241);contexts=[NOMINAL]+[tuple(np.asarray(NOMINAL)+rng.uniform(-1,1,6)*[.01,.012,.009,.035,.025,.025]) for _ in range(a.holdout)]
    rows=[]
    for i,context in enumerate(contexts):
        active=trial(m,t,prep,context,ACTIVE);fixed=trial(m,t,prep,context,FIXED)
        row=dict(index=i,split='calibration' if i==0 else 'heldout',active=active,fixed=fixed);rows.append(row)
        print(i,'active',active['cleanPass'],active['firstContacts'],'fixed',fixed['cleanPass'],fixed['firstContacts'],flush=True)
    hold=rows[1:];report=dict(schemaVersion=1,kind='scaled-standing-volley-feasibility',sourceModelSha256=MODEL_SHA,actorSha256=ONNX_SHA,modelSha256=hashlib.sha256(xml.encode()).hexdigest(),physicsDt=DT,controlDt=.02,gravityMps2=-9.81,netHeightM=NET_TOP,netPlaneX=NET_X,ballRadiusM=RADIUS,ballMassKg=MASS,scope='Deterministic prepared-arm standing practice; not regulation volleyball or a trained ball-aware actor.',preparation=prep_report,holdoutSeed=78241,holdoutActivePasses=sum(x['active']['cleanPass'] for x in hold),holdoutFixedPasses=sum(x['fixed']['cleanPass'] for x in hold),holdoutCount=len(hold),trials=rows)
    a.out.mkdir(parents=True,exist_ok=True);(a.out/'court.xml').write_text(xml);(a.out/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',report['holdoutActivePasses'],report['holdoutFixedPasses'],len(hold))

if __name__=='__main__':main()
