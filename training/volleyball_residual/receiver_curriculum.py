"""Isolated articulated receiver reset from actual measured teammate release.

All ball and B state (including spin, actor history, physical servo state) was
recorded from an actual source pair. Removing A is explicitly a subskill
curriculum; full-pair generalization must be validated separately. No ball or
robot state writes after the single episode reset.
"""
from __future__ import annotations
import argparse, hashlib, json, math
from pathlib import Path
from xml.etree import ElementTree as ET
import mujoco as mj
import numpy as np
from .teammate import make_pair,PairActor
from .standing_volley import smooth
from .teacher import Teacher
from .model import ROOT,POLICY_DIR

OUT=ROOT/'reports/volleyball/receiver-curriculum'
DT=.005


def receiver_model(policy_dir,states):
    xml,f=make_pair(policy_dir,.65,x_offset=1.,yaw_b=math.pi)
    assert hashlib.sha256(xml.encode()).hexdigest()==states['pairModelSha256'],'Source pair checksum mismatch'
    root=ET.fromstring(xml);root.set('model','isolated_B_receiver_actual_A_release')
    world=root.find('worldbody');world.remove(world.find("body[@name='pelvis']"))
    act=root.find('actuator')
    for a in list(act):
        if not a.get('name').startswith('B_'):act.remove(a)
    con=root.find('contact')
    for x in list(con):
        if x.tag=='exclude' and not x.get('body1').startswith('B_'):con.remove(x)
        elif x.tag=='pair' and x.get('geom1')!='floor' and not x.get('geom1').startswith('B_'):con.remove(x)
    for x in list(root.find('sensor')):
        if not x.get('name').startswith('B_'):root.find('sensor').remove(x)
    root.remove(root.find('keyframe'))
    x=ET.tostring(root,encoding='unicode')+'\n';m=mj.MjModel.from_xml_string(x);assert (m.nq,m.nv,m.nu,m.neq)==(57,55,43,0);return x,f


def is_hand(n):return n.startswith('B_') and ('_hand_' in n or 'articulated_palm' in n)


def run(m,t,fingers,state,profile,active=True,feedback=None):
    if not state.get('actualSourcePairHealthy'):raise ValueError('Release state failed source pair gate')
    motion,delay,duration,align,timing,normal_gain,horizontal_goal,fade=profile
    d=mj.MjData(m);c=PairActor(m,t,fingers,'B_');assert c.rq==0 and c.rv==0
    d.qpos[:]=[*state['receiverQpos'],*state['ballQpos']];d.qvel[:]=[*state['receiverQvel'],*state['ballQvel']];d.ctrl[:]=state['receiverCtrl'];c.prior=np.asarray(state['receiverPrior'],np.float32);c.phase=state['receiverPhase'];mj.mj_forward(m,d)
    j=m.joint('volleyball_free');bq=int(j.qposadr[0]);bv=int(j.dofadr[0]);ball=m.geom('volleyball').id;palm=m.geom('B_right_articulated_palm').id;wrist=m.body('B_right_wrist_yaw_link').id;idx=c.arm('right');target=np.asarray(state['receiverTarget'],float);root0=d.qpos[:3].copy();mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[3:7]);R=mat.reshape(3,3);yaw0=math.atan2(R[1,0],R[0,0]);initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact)
    bp=d.qpos[bq:bq+3].copy();vv=d.qvel[bv:bv+3].copy();disc=vv[2]**2-2*9.81*(1.205-bp[2]);pred_t=float((vv[2]+np.sqrt(max(0.,disc)))/9.81);pred=bp[:2]+vv[:2]*pred_t;Jp=np.zeros((3,m.nv));Jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,Jp,Jr,palm);jj=c.v[idx];W=.18;J=np.concatenate([Jp[:,jj],W*Jr[:,jj]],axis=0);pre=np.asarray(state.get("prePredictedInterceptM") if state.get("preAlignmentGain",0.) else [.465,-.342]);reference=np.array([.465,-.342]);shift=np.r_[pred-reference-(pre-reference)*state.get("preAlignmentGain",0.),0.];correction=np.clip(J.T@np.linalg.solve(J@J.T+.0015*np.eye(6),np.concatenate([align*shift,np.zeros(3)])),-.20,.20);shifted=float(np.clip(timing*(pred_t-.276),-.06,.08))
    contacts={};episodes=[];flights=[];samples=[];feedback_trace=[];last=-10;release=None;stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.,support=0,steps=0,warning=False);ok=True
    for tick in range(1200):
        time=tick*DT
        if tick%4==0:
            aim=target.copy();tr=smooth((time-delay-shifted)/duration)
            if active:aim[[0,3,5,4]]+=np.asarray(motion)*tr;aim+=correction*smooth(time/.12)
            if active and normal_gain and release is None and d.qvel[bv+2]<.2:
                incoming=d.qvel[bv:bv+3].copy();goal=np.array([horizontal_goal*.545,horizontal_goal*.839,1.5])-incoming;goal/=max(np.linalg.norm(goal),1e-6);n=d.xmat[wrist].reshape(3,3)[:,1].copy();n*=1 if n[2]>=0 else -1;er=np.cross(n,goal);jp=np.zeros((3,m.nv));jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,jp,jr,palm);jjw=c.v[idx[4:7]];Jw=jr[:,jjw];delta=Jw.T@np.linalg.solve(Jw@Jw.T+.03*np.eye(3),normal_gain*er);aim[4:7]+=np.clip(delta,-.2,.2)*smooth((time-.08)/.08)
            if active and feedback is not None and release is None and time>=.02:
                fg,lead,offset_y,limit=feedback
                # Project the physically measured ball and moving palm to a
                # local descending contact plane, then adjust servo targets.
                # No state, contact or force writes. B's live Jacobian includes
                # all source articulated joint and free-base velocities.
                jp=np.zeros((3,m.nv));jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,jp,jr,palm)
                point=d.geom_xpos[palm].copy();pv=jp@d.qvel;ballp=d.qpos[bq:bq+3].copy();ballv=d.qvel[bv:bv+3].copy()
                relative_z=ballp[2]-point[2]-.13;relative_v=ballv[2]-np.clip(pv[2],-1.,1.)*lead
                disc=relative_v**2+2*9.81*relative_z
                horizon=float(np.clip((relative_v+np.sqrt(max(0.,disc)))/9.81,0.,.30))
                error=ballp[:2]+ballv[:2]*horizon-point[:2]-np.clip(pv[:2],-.7,.7)*horizon*lead-np.array([-.020,offset_y])
                jj=c.v[idx];W=.18;J=np.concatenate([jp[:,jj],W*jr[:,jj]],axis=0)
                delta=J.T@np.linalg.solve(J@J.T+.01*np.eye(6),np.r_[fg*np.clip(error,-.15,.15),0.,0.,0.,0.]);de=np.clip(delta,-limit,limit)*smooth((time-.02)/.06)
                aim+=de;feedback_trace.append(dict(timeS=time,horizonS=horizon,errorM=error.tolist(),actualPalmVelocityMps=pv.tolist(),correctionRad=de.tolist()))
            fb=release['step']*DT if release else .65;cmd=np.zeros(3,np.float32)
            if time>fb+.08:
                Rbuf=np.zeros(9);mj.mju_quat2Mat(Rbuf,d.qpos[3:7]);R=Rbuf.reshape(3,3);err=root0[:2]-d.qpos[:2];world=np.clip(1.2*err-.2*d.qvel[:2],-.35,.35);local=R.T@np.array([*world,0.]);yaw=math.atan2(R[1,0],R[0,0]);dyaw=math.atan2(math.sin(yaw-yaw0),math.cos(yaw-yaw0));cmd=np.array([local[0],local[1],np.clip(-.7*dyaw,-.2,.2)],np.float32)
                if np.linalg.norm(err)<.04 and abs(dyaw)<.08:cmd.fill(0.)
            c.controls(d,cmd,aim,idx,1-smooth((time-fb)/fade))
        mj.mj_step(m,d);step=tick+1;touch=[];foot=False
        for ct in d.contact:
            if ct.dist>0:continue
            a,b=map(int,ct.geom);na,nb=m.geom(a).name,m.geom(b).name
            if 'floor' in (na,nb):foot|=(nb if na=='floor' else na).startswith(('B_left_foot','B_right_foot'))
            if ball in (a,b):n=nb if a==ball else na;contacts.setdefault(n,step);touch.append(n)
        if touch:
            if len(samples)>=5:flights.append(dict(first=samples[0][0],last=samples[-1][0],gravityMps2=float(np.polyfit(np.asarray(samples)[:,0]*DT,np.asarray(samples)[:,1],1)[0]),verticalStartMps=samples[0][1],maxHeightM=max(x[2] for x in samples)))
            samples=[]
        elif episodes and 'floor' not in contacts:samples.append([step,float(d.qvel[bv+2]),float(d.qpos[bq+2])])
        if any(is_hand(n) for n in touch):
            n=d.xmat[wrist].reshape(3,3)[:,1].tolist();data=dict(last=step,positionM=d.qpos[bq:bq+3].tolist(),velocityMps=d.qvel[bv:bv+3].tolist(),palmNormal=n,palmCenterM=d.geom_xpos[palm].tolist())
            if not episodes or step>last+4:episodes.append(dict(first=step,geoms=sorted(set(touch)),**data))
            else:episodes[-1].update(**data,geoms=sorted(set(episodes[-1]['geoms']+touch)))
            last=step
        elif not touch and episodes and release is None and 'floor' not in contacts:release=dict(step=step,velocityMps=d.qvel[bv:bv+3].tolist(),positionM=d.qpos[bq:bq+3].tolist())
        stats['minHeightM']=min(stats['minHeightM'],float(d.qpos[2]));stats['peakTiltRad']=max(stats['peakTiltRad'],float(2*np.arcsin(min(1.,np.hypot(d.qpos[4],d.qpos[5])))));stats['peakForceFraction']=max(stats['peakForceFraction'],float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))));stats['support']+=int(foot);stats['steps']+=1;stats['warning']|=bool(d.warning.number.any())
        ok=bool(stats['minHeightM']>.65 and stats['peakTiltRad']<.25 and stats['peakForceFraction']<=1.000001 and not stats['warning'] and np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all())
        if not ok:break
    drift=float(np.linalg.norm(d.qpos[:2]-root0[:2]));recovered=bool(ok and drift<.2 and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15);floor=contacts.get('floor');clean=bool(not initial and recovered and episodes and flights and floor and all(is_hand(n) or n=='floor' or st>floor for n,st in contacts.items()) and flights[0]['first']==episodes[0]['last']+1 and flights[0]['last']-flights[0]['first']>=20 and abs(flights[0]['gravityMps2']+9.81)<.02)
    vertical=flights[0]['verticalStartMps'] if flights else None;horizontal=float(np.linalg.norm(episodes[0]['velocityMps'][:2])) if episodes else None;apex=flights[0]['maxHeightM']-episodes[0]['positionM'][2] if flights and episodes else None
    weak=bool(clean and vertical>.7 and horizontal<1.0 and apex>.025);strong=bool(clean and vertical>1.2 and horizontal<.75 and apex>.05)
    return dict(split=state['split'],index=state['index'],seed=state['seed'],sourceReleaseStep=state['sourceReleaseStep'],profile=list(profile),active=active,feedback=feedback,feedbackTrace=feedback_trace,initialOverlap=initial,predictedInterceptM=pred.tolist(),predictedInterceptSeconds=pred_t,alignmentCorrectionRad=correction.tolist(),contacts=contacts,episodes=episodes,flights=flights,verticalReleaseMps=vertical,horizontalReleaseMps=horizontal,apexGainM=apex,recovered=recovered,rootDriftM=drift,weakGate=weak,strongGate=strong,valid=ok,**stats)

PROFILES=(
    ((-.3,-.4,0.,0.),.12,.12,0.,0.,0.,.35,.25),
    ((-.3,-.4,0.,0.),.12,.12,1.,1.,0.,.35,.25),
    ((-.3,-.4,0.,0.),.12,.12,1.5,1.,0.,.35,.25),
    ((-.4,-.6,-.25,.2),.12,.12,1.,1.,0.,.35,.25),
    ((-.3,-.4,0.,0.),.12,.12,1.,1.,.25,.35,.25),
    ((-.3,-.4,0.,0.),.12,.12,1.,1.,.25,0.,.25),
)

def score(r):return (2. if r['strongGate'] else 1. if r['weakGate'] else 0.)+.01*float(r['recovered'])

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--policy-dir',type=Path,default=POLICY_DIR);p.add_argument('--out',type=Path,default=OUT);a=p.parse_args();source=json.loads((a.out/'actual-a-release-states.json').read_text());xml,f=receiver_model(a.policy_dir,source);m=mj.MjModel.from_xml_string(xml);t=Teacher(a.policy_dir);cal=[x for x in source['states'] if x['split']=='calibration' and x['index']>0 and x.get('actualSourcePairHealthy')][:12];held=[x for x in source['states'] if x['split']=='heldout' and x['index']>0 and x.get('actualSourcePairHealthy')];assert len(cal)==12 and len(held)==24
    rows=[]
    for state in cal:
        trial=[run(m,t,f,state,p) for p in PROFILES];rows.append(trial);print('CAL',state['index'],[x['strongGate'] for x in trial],[x['weakGate'] for x in trial],flush=True)
    scores=[sum(score(row[i]) for row in rows) for i in range(len(PROFILES))];best=int(np.argmax(scores));print('SELECT',best,scores,flush=True);results=[]
    for state in held:
        active=run(m,t,f,state,PROFILES[best]);static=run(m,t,f,state,PROFILES[0]);fixed=run(m,t,f,state,PROFILES[best],False);results.append(dict(index=state['index'],active=active,static=static,fixed=fixed));print('HELD',state['index'],active['strongGate'],static['strongGate'],fixed['strongGate'],active['weakGate'],static['weakGate'],fixed['weakGate'],flush=True)
    report=dict(schemaVersion=1,kind='isolated-receiver-actual-release-curriculum',scope='Receiver B only; actual captured A-release state at reset; no in-episode writes; no pair-game claim.',sourcePairSha256=source['pairModelSha256'],sourceStatesSha256=hashlib.sha256((a.out/'actual-a-release-states.json').read_bytes()).hexdigest(),receiverModelSha256=hashlib.sha256(xml.encode()).hexdigest(),profiles=PROFILES,selected=best,calibration=rows,heldout=results,heldoutCount=len(held),results={k:dict(strong=sum(x[k]['strongGate'] for x in results),weak=sum(x[k]['weakGate'] for x in results),recovered=sum(x[k]['recovered'] for x in results)) for k in ('active','static','fixed')})
    (a.out/'receiver.xml').write_text(xml);(a.out/'evaluation.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',report['results'],flush=True)
if __name__=='__main__':main()
