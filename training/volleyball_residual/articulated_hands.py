"""Simulation-only source-derived articulated G1 hand compatibility experiment.

The 14 finger joints change masses and dynamics. Original 98→29 actor ABI
is deliberately isolated by names, never treated as 43-output hand policy.
"""
from __future__ import annotations
import argparse
import copy
import hashlib
import json
from pathlib import Path
from xml.etree import ElementTree as ET
import mujoco as mj
import numpy as np
from .model import ROOT,POLICY_DIR,MODEL_SHA,ONNX_SHA,DT,build,txt
from .teacher import Teacher
from .baseline import COMMANDS

REF='0b8773ab17a2472e819ac366cd9f73d4df352435'
SRC=ROOT/'reports/volleyball/receive-set'
XML_BLOB='fddc797985ccca1ab50d40ca70d7a2222c930595'
LICENSE_BLOB='62637c8d1416c57ef1aafdf0d4867502e96b9164'

def git_blob(path):
    b=path.read_bytes();return hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()

def make_model(policy_dir,source=SRC):
    assert git_blob(source/'g1_with_hands.xml')==XML_BLOB and git_blob(source/'LICENSE')==LICENSE_BLOB
    raw=ET.parse(source/'g1_with_hands.xml').getroot();hulls=json.loads((source/'articulated-hulls.json').read_text());assert hulls['reference']==REF
    root=ET.fromstring(build(policy_dir));root.set('model','official_g1_articulated_hands_research');world=root.find('worldbody');asset=root.find('asset');act=root.find('actuator');keys=root.find('keyframe');orig_model=mj.MjModel.from_xml_string(build(policy_dir));orig_data=mj.MjData(orig_model);mj.mj_resetDataKeyframe(orig_model,orig_data,0)
    root.remove(keys)
    for side in ('left','right'):
        wrist=world.find(f".//body[@name='{side}_wrist_yaw_link']");source_wrist=raw.find(f".//body[@name='{side}_wrist_yaw_link']")
        wrist.remove(wrist.find('inertial'));wrist.insert(0,copy.deepcopy(source_wrist.find('inertial')))
        for g in list(wrist.findall('geom')):
            if g.get('name') in (f'{side}_hand_collision',f'{side}_rubber_hand_contact'):wrist.remove(g)
        # Remove superseded rubber collision mesh; it is a different hand.
        for g in list(asset.findall('mesh')):
            if g.get('name')==f'{side}_rubber_hand_contact_hull':asset.remove(g)
        def collision(g,name):
            out=copy.deepcopy(g);out.attrib.pop('class',None);out.set('name',name);out.set('type',g.get('type','mesh'));out.set('group','3');out.set('contype','1');out.set('conaffinity','1');out.set('condim','3');out.set('priority','0');out.set('density','0');out.set('friction','1 .005 .0001');out.set('rgba','.64 .68 .71 1')
            if g.get('mesh'):
                mesh=g.get('mesh');h=hulls['meshes'][mesh]
                assert h['maxSampledSupportDeficitM']<.0005
                if asset.find(f"mesh[@name='{mesh}']") is None:ET.SubElement(asset,'mesh',name=mesh,vertex=txt([v for p in h['vertices'] for v in p]))
            return out
        for g in source_wrist.findall('geom'):
            if g.get('class')=='collision' and g.get('mesh')==f'{side}_hand_palm_link':wrist.append(collision(g,f'{side}_articulated_palm'))
        for child in source_wrist.findall('body'):
            if '_hand_' not in child.get('name',''):continue
            b=copy.deepcopy(child)
            for link in b.iter('body'):
                j=link.find('joint');assert j is not None;j.set('armature','.01');j.set('frictionloss','.3')
                for g in list(link.findall('geom')):
                    link.remove(g)
                    if g.get('class')=='collision':link.append(collision(g,link.get('name')+'_collision'))
                a=raw.find(f"actuator/position[@joint='{j.get('name')}']");assert a is not None
                ET.SubElement(act,'position',name=j.get('name'),joint=j.get('name'),kp='500',dampratio='1',inheritrange='1',forcerange=a.get('forcerange'))
            wrist.append(b)
    model=mj.MjModel.from_xml_string(ET.tostring(root,encoding='unicode'))
    assert (model.nq,model.nv,model.nu)==(57,55,43)
    d=mj.MjData(model);finger_targets={}
    for j in range(orig_model.njnt):
        old=orig_model.joint(j);new=model.joint(old.name);n=7 if orig_model.jnt_type[j]==mj.mjtJoint.mjJNT_FREE else 1;d.qpos[new.qposadr[0]:new.qposadr[0]+n]=orig_data.qpos[old.qposadr[0]:old.qposadr[0]+n]
    for i in range(orig_model.nu):d.ctrl[model.actuator(orig_model.actuator(i).name).id]=orig_data.ctrl[i]
    for i in range(orig_model.nu,model.nu):
        a=model.actuator(i);j=model.joint(int(model.actuator_trnid[i,0]));side=j.name.split('_')[0];value=(1 if side=='left' else -1)*1.05 if '_thumb_1_' in j.name else 0.;value=float(np.clip(value,*j.range));d.qpos[j.qposadr[0]]=value;d.ctrl[i]=value;finger_targets[j.name]=value
    ET.SubElement(ET.SubElement(root,'keyframe'),'key',name='init_state',qpos=txt(d.qpos),ctrl=txt(d.ctrl))
    xml=ET.tostring(root,encoding='unicode')+'\n'
    return xml,finger_targets

class SplitActor:
    """Original teacher channels plus separate source-limit finger servos."""
    def __init__(self,m,t,fingers):
        self.m=m;self.t=t;self.phase=0.;self.prior=np.zeros(29,np.float32)
        self.q=np.array([m.joint(n).qposadr[0] for n in t.names]);self.v=np.array([m.joint(n).dofadr[0] for n in t.names]);self.a=np.array([m.actuator(n).id for n in t.names]);self.fingers={m.actuator(n).id:v for n,v in fingers.items()}
        assert len(set(self.a))==29 and len(self.fingers)==14 and not set(self.a)&set(self.fingers)
        np.testing.assert_allclose(m.actuator_gainprm[self.a,0],t.kp,atol=.002);np.testing.assert_allclose(-m.actuator_biasprm[self.a,2],t.kd,atol=.002)
    def controls(self,d,cmd):
        self.phase=(self.phase+.02/.6)%1;mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[3:7]);R=mat.reshape(3,3);gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*self.phase),np.cos(2*np.pi*self.phase)]
        obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[self.q]-self.t.default,d.qvel[self.v],self.prior]).astype(np.float32);assert obs.shape==(98,) and np.isfinite(obs).all()
        a=self.t.actor(obs.reshape(1,98));self.prior=a.copy();d.ctrl[self.a]=self.t.default+self.t.scale*a
        for aid,target in self.fingers.items():d.ctrl[aid]=target

def trace(m,t,fingers,cmd):
    d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);c=SplitActor(m,t,fingers);start=d.qpos[:3].copy();min_z=2.;peak_tilt=0.;peak_force=0.;support=0;time=0.;fraction=0.;ball=m.geom('volleyball').id;robotBall=False;warning=False
    for k in range(400):
        c.controls(d,np.array(cmd,np.float32))
        for _ in range(4):
            mj.mj_step(m,d);time=float(d.time);min_z=min(min_z,float(d.qpos[2]));peak_tilt=max(peak_tilt,float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))));peak_force=max(peak_force,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))));feet=set()
            for ct in d.contact:
                a,b=map(int,ct.geom);n1=m.geom(a).name;n2=m.geom(b).name
                if 'floor' in (n1,n2):
                    other=n2 if n1=='floor' else n1
                    if other.startswith('left_foot'):feet.add('left')
                    if other.startswith('right_foot'):feet.add('right')
                if ball in (a,b) and m.geom_bodyid[b if a==ball else a]>0:robotBall=True
            support+=int(bool(feet));fraction+=1
            warning=bool(d.warning.number.any())
            if warning or min_z<.65 or peak_tilt>.25 or peak_force>1.000001 or not np.isfinite(d.qpos).all():break
        if warning or min_z<.65 or peak_tilt>.25 or peak_force>1.000001 or not np.isfinite(d.qpos).all():break
    return dict(command=list(cmd),seconds=time,minHeightM=min_z,peakTiltRad=peak_tilt,peakForceFraction=peak_force,displacementM=(d.qpos[:3]-start).tolist(),footSupportFraction=support/max(fraction,1),robotBallContact=robotBall,solverWarning=warning,passed=bool(time>=7.999 and min_z>.65 and peak_tilt<.25 and peak_force<=1.000001 and not robotBall and not warning and support/fraction>.7))

def main():
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('--policy-dir',type=Path,default=POLICY_DIR);a.add_argument('--source',type=Path,default=SRC);args=a.parse_args()
    xml,fingers=make_model(args.policy_dir,args.source);m=mj.MjModel.from_xml_string(xml);t=Teacher(args.policy_dir);original=mj.MjModel.from_xml_string(build(args.policy_dir));results=[]
    for cmd in COMMANDS:
        row=trace(m,t,fingers,cmd);results.append(row);print(json.dumps(row),flush=True)
    report=dict(schemaVersion=1,kind='articulated-hand-compatibility-not-trained',sourceRevision=REF,sourceXmlBlob=XML_BLOB,sourceLicenseBlob=LICENSE_BLOB,sourcePolicySha256=ONNX_SHA,sourcePhysicsSha256=MODEL_SHA,derivedSha256=hashlib.sha256(xml.encode()).hexdigest(),nq=m.nq,nv=m.nv,actuators=m.nu,policyObs=98,policyActions=29,independentFingerActuators=14,originalRobotMassKg=float(original.body_mass[1:original.nbody-1].sum()),derivedRobotMassKg=float(m.body_mass[1:m.nbody-1].sum()),fingerTargets=fingers,results=results,passed=sum(x['passed'] for x in results),scope='Source-derived mesh support hulls and actual finger joints; original locomotion actor mapped by names, changed dynamics invalidate previous equivalence. No learned hand or volleyball claim.')
    (args.source/'articulated-court.xml').write_text(xml);(args.source/'articulated-compatibility.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('RESULT',report['passed'],len(results),report['originalRobotMassKg'],report['derivedRobotMassKg'])
if __name__=='__main__':main()
