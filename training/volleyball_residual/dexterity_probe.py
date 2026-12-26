"""Actual source-derived palm/finger motion with passive incoming volleyball.

This is a low-hand contact/curl probe, not a legal volleyball set, trained
finger behavior or pose replay. Matched fixed fingers and all failures retained.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from .articulated_hands import make_model,SplitActor,SRC
from .standing_volley import smooth,update_envelope
from .model import POLICY_DIR
from .teacher import Teacher

class Probe:
    def __init__(self,policy_dir):
        self.t=Teacher(policy_dir);xml,self.fingers=make_model(policy_dir);self.m=m=mj.MjModel.from_xml_string(xml);self.inds=np.array([[self.t.names.index(side+'_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')] for side in ('left','right')]);d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);c=SplitActor(m,self.t,self.fingers)
        for _ in range(150):
            c.controls(d,np.zeros(3,np.float32))
            for _ in range(4):mj.mj_step(m,d)
        self.init=(d.qpos.copy(),d.qvel.copy(),d.ctrl.copy(),c.prior.copy(),c.phase);self.start=d.qpos[c.q[self.inds]].copy();self.palms=[m.geom(side+'_articulated_palm').id for side in ('left','right')];self.tips=[[m.geom(side+'_hand_'+n+'_link_collision').id for n in ('thumb_2','index_1','middle_1')] for side in ('left','right')];j=m.joint('volleyball_free');self.bq=j.qposadr[0];self.bv=j.dofadr[0];self.ball=m.geom('volleyball').id
    def reset(self,state):
        q,v,u,prior,phase=state;d=mj.MjData(self.m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;mj.mj_forward(self.m,d);c=SplitActor(self.m,self.t,self.fingers);c.prior=prior.copy();c.phase=phase;return d,c
    def drive(self,c,d,target,cap=5.,gain=1.,curl=0.):
        c.controls(d,np.zeros(3,np.float32));base=c.prior.copy();res=np.zeros(29,np.float32);idx=self.inds;t=self.t;m=self.m;res[idx]=np.clip((target-t.default[idx])/t.scale[idx]-base[idx],-cap,cap)*gain;applied=base+res;c.prior=applied.copy();d.ctrl[c.a]=t.default+t.scale*applied
        for name,x in self.fingers.items():
            j=m.joint(name);v=x
            if 'index' in name or 'middle' in name:v=(1 if name.startswith('right') else -1)*curl
            elif '_thumb_2_' in name:v=(1 if name.startswith('left') else -1)*curl
            d.ctrl[m.actuator(name).id]=np.clip(v,*j.range)
    def prepare(self):
        d,c=self.reset(self.init);target=self.start.copy();target[:,0]=-.3;target[:,1]=[.35,-.35];target[:,2]=0;target[:,3]=.3;target[:,4:6]=0
        stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.)
        for k in range(250):
            w=np.array([smooth((k+1)/150),smooth((k+1-50)/150)])[:,None];self.drive(c,d,self.start+(target-self.start)*w,cap=2.)
            for _ in range(4):
                mj.mj_step(self.m,d)
                if not update_envelope(self.m,d,stats):raise RuntimeError('Preparation outside physical envelope')
        drift=float(np.linalg.norm(d.qpos[:2]-self.init[0][:2]));assert drift<.2
        self.prepared=(d.qpos.copy(),d.qvel.copy(),d.ctrl.copy(),c.prior.copy(),c.phase);self.target=target;self.origin=d.geom_xpos[self.tips[1][1]].copy()
        return dict(**stats,rootDriftM=drift,actualArmQpos=d.qpos[c.q[self.inds]].tolist(),palmsM=d.geom_xpos[self.palms].tolist(),fingerTipsM=d.geom_xpos[self.tips].tolist(),rightIndexOriginM=self.origin.tolist())
    def trial(self,context,motion):
        dx,dy,dz,vz=context;curl,start,dur,sp,el=motion;m=self.m;bq=self.bq;bv=self.bv;ball=self.ball;d,c=self.reset(self.prepared);d.qpos[bq:bq+3]=self.origin+[dx,dy,dz];d.qpos[bq+3:bq+7]=[1,0,0,0];d.qvel[bv:]=[0,0,vz,0,0,0];mj.mj_forward(m,d)
        initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact);episodes=[];last=0;maxvz=-9.;maxz=-9.;first={};stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;finger_motion=0.;support=0;first_release=None;start_q={n:d.qpos[m.joint(n).qposadr[0]] for n in self.fingers}
        for k in range(600):
            time=k*DT
            if k%4==0:
                tr=smooth((time-start)/dur);aim=self.target.copy();aim[1,0]+=sp*tr;aim[1,3]+=el*tr;self.drive(c,d,aim,cap=3.5,gain=1-smooth((time-.65)/.85),curl=curl*tr*(1-smooth((time-.5)/.4)))
            mj.mj_step(m,d);step=k+1;touch=[];feet=set();finger_motion=max(finger_motion,max(abs(d.qpos[m.joint(n).qposadr[0]]-x) for n,x in start_q.items()))
            for ct in d.contact:
                a,b=map(int,ct.geom);n1=m.geom(a).name;n2=m.geom(b).name
                if 'floor' in (n1,n2) and ct.dist<=0:
                    other=n2 if n1=='floor' else n1
                    if other.startswith('left_foot'):feet.add('left')
                    if other.startswith('right_foot'):feet.add('right')
                if ball in (a,b) and ct.dist<=0:
                    name=n2 if a==ball else n1;first.setdefault(name,step);touch.append(name)
            support+=int(bool(feet))
            if any('_hand_' in x or 'articulated_palm' in x for x in touch):
                if step>last+4 or not episodes:episodes.append(dict(first=step,last=step,geoms=sorted(set(touch)),positionM=d.qpos[bq:bq+3].tolist(),velocityMps=d.qvel[bv:bv+3].tolist()))
                else:episodes[-1].update(last=step,geoms=sorted(set(episodes[-1]['geoms']+touch)),positionM=d.qpos[bq:bq+3].tolist(),velocityMps=d.qvel[bv:bv+3].tolist())
                last=step
            elif last and 'floor' not in first:
                if first_release is None:first_release=dict(step=step,velocityMps=d.qvel[bv:bv+3].tolist())
                maxvz=max(maxvz,float(d.qvel[bv+2]));maxz=max(maxz,float(d.qpos[bq+2]))
            ok=update_envelope(m,d,stats)
            if not ok:break
        drift=float(np.linalg.norm(d.qpos[:2]-self.prepared[0][:2]));recovered=bool(ok and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15 and drift<.2);hand=min((step for name,step in first.items() if '_hand_' in name or 'articulated_palm' in name),default=None);finger=min((step for name,step in first.items() if '_hand_' in name),default=None)
        contact=bool(not initial and recovered and finger and hand==min(first.values()) and ('floor' not in first or finger<first['floor']))
        # A receive→set needs two distinct upward contact releases with
        # meaningful separation, no other collision before the second touch,
        # and a measurable upward flight. This conservative gate rejects
        # a long squeeze, rebound from floor/net, or incidental contact.
        upward=bool(contact and len(episodes)>=2 and episodes[1]['first']-episodes[0]['last']>=20 and episodes[0]['velocityMps'][2]>1.5 and episodes[1]['velocityMps'][2]>1.5 and maxz>=1.2 and all('_hand_' in n or 'articulated_palm' in n or st>episodes[1]['last'] for n,st in first.items()))
        return dict(context=list(context),motion=list(motion),initialOverlap=initial,contacts=first,episodes=episodes,firstRelease=first_release,maxVz=maxvz,apex=maxz,fingerMotionRad=float(finger_motion),recovered=recovered,rootDriftM=drift,supportFraction=support/(k+1),valid=ok,physicalFingerContact=contact,upwardSet=upward,**stats)

DT=.005

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--policy-dir',type=Path,default=POLICY_DIR);p.add_argument('--out',type=Path,default=SRC/'dexterity-contact.json');p.add_argument('--heldout',type=int,default=12);a=p.parse_args();assert 1<=a.heldout<=64
    probe=Probe(a.policy_dir);prepared=probe.prepare();rng=np.random.default_rng(41987);nom=np.array([0.,0.,.25,-.3]);contexts=[nom]+[nom+rng.uniform(-1,1,4)*[.02,.02,.012,.04] for _ in range(a.heldout)];rows=[]
    for i,x in enumerate(contexts):
        active=probe.trial(x,[1.,.08,.15,0.,0.]);fixed=probe.trial(x,[0.,.08,.15,0.,0.]);rows.append(dict(index=i,active=active,fixed=fixed));print(i,active['physicalFingerContact'],fixed['physicalFingerContact'],active['fingerMotionRad'],active['maxVz'],flush=True)
    held=rows[1:];report=dict(schemaVersion=1,kind='articulated-finger-contact-probe',scope='Actual palm/index and finger actuation, low hand height, not upward volleyball set.',seed=41987,prepare=prepared,activeFingerContacts=sum(x['active']['physicalFingerContact'] for x in held),fixedFingerContacts=sum(x['fixed']['physicalFingerContact'] for x in held),heldoutCount=len(held),rows=rows)
    a.out.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',report['activeFingerContacts'],report['fixedFingerContacts'],len(held))
if __name__=='__main__':main()
