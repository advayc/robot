"""Two separate articulated G1 actors sharing one actual MuJoCo ball court.

Native simulation-only compatibility and prepared teammate stages. Each actor
keeps original 98→29 ABI and independent source-limit 14 finger servos.
"""
from __future__ import annotations
import argparse,copy,hashlib,json
from pathlib import Path
from xml.etree import ElementTree as ET
import mujoco as mj
import numpy as np
from .articulated_hands import make_model,SRC
from .model import ROOT,POLICY_DIR,DT,txt
from .teacher import Teacher
from .standing_volley import smooth

OUT=ROOT/'reports/volleyball/articulated-teammate'


def make_pair(policy_dir,separation=.65,experimental_material=True,x_offset=0.,yaw_b=0.):
    if not .55<=separation<=1.2 or not -1.2<=x_offset<=1.2:raise ValueError('Bounded teammate separation/offset')
    xml,fingers=make_model(policy_dir);original=mj.MjModel.from_xml_string(xml);od=mj.MjData(original);mj.mj_resetDataKeyframe(original,od,0)
    root=ET.fromstring(xml);root.set('model','two_articulated_g1_teammate_research');world=root.find('worldbody');act=root.find('actuator');contact=root.find('contact');sensor=root.find('sensor');body=world.find("body[@name='pelvis']")
    clone=copy.deepcopy(body)
    for el in clone.iter():
        if 'name' in el.attrib:el.set('name','B_'+el.get('name'))
    clone.set('pos',txt([x_offset,-separation,.79]));clone.set('quat',txt([np.cos(yaw_b/2),0,0,np.sin(yaw_b/2)]));world.insert(1,clone)
    for el in list(act):
        a=copy.deepcopy(el);a.set('name','B_'+a.get('name'));a.set('joint','B_'+a.get('joint'));act.append(a)
    for el in list(contact):
        if el.tag=='exclude':
            a=copy.deepcopy(el);a.set('body1','B_'+a.get('body1'));a.set('body2','B_'+a.get('body2'));contact.append(a)
    for el in list(sensor):
        a=copy.deepcopy(el);a.set('name','B_'+a.get('name'))
        for key in ('site','body'):
            if key in a.attrib:a.set(key,'B_'+a.get(key))
        sensor.append(a)
    if experimental_material:
        for i in range(original.ngeom):
            n=original.geom(i).name
            if '_hand_' in n or 'articulated_palm' in n:
                for prefix in ('','B_'):ET.SubElement(contact,'pair',geom1=prefix+n,geom2='volleyball',condim='3',solref='-35000 -22',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
    root.remove(root.find('keyframe'))
    m=mj.MjModel.from_xml_string(ET.tostring(root,encoding='unicode'));d=mj.MjData(m)
    assert (m.nq,m.nv,m.nu,m.neq)==(107,104,86,0)
    for j in range(original.njnt):
        old=original.joint(j);n=7 if original.jnt_type[j]==mj.mjtJoint.mjJNT_FREE else 1
        for prefix in ('',) if old.name=='volleyball_free' else ('','B_'):
            new=m.joint(prefix+old.name);d.qpos[new.qposadr[0]:new.qposadr[0]+n]=od.qpos[old.qposadr[0]:old.qposadr[0]+n]
            if prefix and old.name=='floating_base_joint':
                adr=new.qposadr[0];d.qpos[adr]+=x_offset;d.qpos[adr+1]-=separation;d.qpos[adr+3:adr+7]=[np.cos(yaw_b/2),0,0,np.sin(yaw_b/2)]
    for i in range(original.nu):
        old=original.actuator(i).name
        for prefix in ('','B_'):d.ctrl[m.actuator(prefix+old).id]=od.ctrl[i]
    ET.SubElement(ET.SubElement(root,'keyframe'),'key',name='init_state',qpos=txt(d.qpos),ctrl=txt(d.ctrl))
    return ET.tostring(root,encoding='unicode')+'\n',fingers

class PairActor:
    def __init__(self,m,t,fingers,prefix):
        self.m=m;self.t=t;self.p=prefix;self.phase=0.;self.prior=np.zeros(29,np.float32);root=m.joint(prefix+'floating_base_joint');self.rq=int(root.qposadr[0]);self.rv=int(root.dofadr[0]);self.q=np.array([m.joint(prefix+n).qposadr[0] for n in t.names]);self.v=np.array([m.joint(prefix+n).dofadr[0] for n in t.names]);self.a=np.array([m.actuator(prefix+n).id for n in t.names]);self.fingers={m.actuator(prefix+n).id:v for n,v in fingers.items()}
        assert len(set(self.a))==29 and len(self.fingers)==14 and not set(self.a)&set(self.fingers)
        np.testing.assert_allclose(m.actuator_gainprm[self.a,0],t.kp,atol=.002);np.testing.assert_allclose(-m.actuator_biasprm[self.a,2],t.kd,atol=.002)
    def controls(self,d,cmd,target=None,indices=None,gain=1.):
        self.phase=(self.phase+.02/.6)%1;mat=np.zeros(9);mj.mju_quat2Mat(mat,d.qpos[self.rq+3:self.rq+7]);R=mat.reshape(3,3);gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*self.phase),np.cos(2*np.pi*self.phase)]
        obs=np.concatenate([d.qvel[self.rv+3:self.rv+6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[self.q]-self.t.default,d.qvel[self.v],self.prior]).astype(np.float32);assert obs.shape==(98,) and np.isfinite(obs).all()
        a=self.t.actor(obs.reshape(1,98))
        if target is not None:
            assert indices is not None and target.shape==(7,)
            a[indices]+=np.clip((target-self.t.default[indices])/self.t.scale[indices]-a[indices],-5,5)*gain
        self.prior=a.copy();d.ctrl[self.a]=self.t.default+self.t.scale*a
        for aid,value in self.fingers.items():d.ctrl[aid]=value
    def arm(self,side):return np.array([self.t.names.index(side+'_'+n+'_joint') for n in ('shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw')])


def contact_sets(m,d):
    feet=[set(),set()];robot_collision=False;ball_touch=[];ball=m.geom('volleyball').id
    for ct in d.contact:
        if ct.dist>0:continue
        a,b=map(int,ct.geom);na,nb=m.geom(a).name,m.geom(b).name;ba=m.geom_bodyid[a];bb=m.geom_bodyid[b];bna,bnb=m.body(ba).name,m.body(bb).name
        if ba>0 and bb>0 and a!=ball and b!=ball and bna.startswith('B_')!=bnb.startswith('B_'):robot_collision=True
        if 'floor' in (na,nb):
            n=nb if na=='floor' else na;ix=int(n.startswith('B_'));n=n.removeprefix('B_')
            if n.startswith('left_foot'):feet[ix].add('left')
            if n.startswith('right_foot'):feet[ix].add('right')
        if ball in (a,b):ball_touch.append(nb if a==ball else na)
    return feet,robot_collision,ball_touch


def envelope(m,d,actors,stats):
    feet,collision,ball_contacts=contact_sets(m,d);stats['robotCollision']|=collision
    if collision and not stats.get('firstRobotCollision'):
        for ct in d.contact:
            a,b=map(int,ct.geom);ba,bb=m.geom_bodyid[a],m.geom_bodyid[b];na,nb=m.geom(a).name,m.geom(b).name
            if ct.dist<=0 and ba>0 and bb>0 and 'volleyball' not in (na,nb) and m.body(ba).name.startswith('B_')!=m.body(bb).name.startswith('B_'):
                stats['firstRobotCollision']={'step':stats['steps']+1,'geoms':[na,nb]};break
    for i,c in enumerate(actors):
        q=d.qpos[c.rq:c.rq+7];stats['minHeight'][i]=min(stats['minHeight'][i],float(q[2]));stats['peakTilt'][i]=max(stats['peakTilt'][i],float(2*np.arcsin(min(1.,np.hypot(q[4],q[5])))));stats['support'][i]+=int(bool(feet[i]));
    stats['peakForce']=max(stats['peakForce'],float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))));stats['steps']+=1
    stats['warning']|=bool(d.warning.number.any());valid=bool(min(stats['minHeight'])>.65 and max(stats['peakTilt'])<.25 and stats['peakForce']<=1.000001 and not stats['robotCollision'] and not stats['warning'] and np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all());return valid,ball_contacts

def stats0():return dict(minHeight=[2.,2.],peakTilt=[0.,0.],support=[0,0],steps=0,peakForce=0.,robotCollision=False,warning=False,firstRobotCollision=None)

def prepare(m,t,fingers,roll_a=.2,roll_b=.2,side_b='left'):
    d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);actors=[PairActor(m,t,fingers,''),PairActor(m,t,fingers,'B_')];zero=np.zeros(3,np.float32);stats=stats0()
    for _ in range(150):
        for c in actors:c.controls(d,zero)
        for _ in range(4):
            mj.mj_step(m,d);ok,bc=envelope(m,d,actors,stats)
            if not ok:raise RuntimeError('Pair stand failed')
    idx=[actors[0].arm('right'),actors[1].arm(side_b)];qstart=[d.qpos[c.q[ii]].copy() for c,ii in zip(actors,idx)];targets=[qstart[0].copy(),qstart[1].copy()]
    # Mirror physically prepared single-arm task; no mirrored state writes.
    targets[0][:6]=[-1.5,-roll_a,0,.4,-1.3,.2];targets[1][:6]=[-1.5,roll_b if side_b=='left' else -roll_b,0,.4,1.3 if side_b=='left' else -1.3,.2]
    stats=stats0();ok=True
    for k in range(250):
        for i,c in enumerate(actors):c.controls(d,zero,qstart[i]+(targets[i]-qstart[i])*smooth((k+1-50)/150),idx[i])
        for _ in range(4):
            mj.mj_step(m,d);ok,bc=envelope(m,d,actors,stats)
            if not ok:break
        if not ok:break
    palms=[d.geom_xpos[m.geom('right_articulated_palm').id].copy(),d.geom_xpos[m.geom('B_'+side_b+'_articulated_palm').id].copy()];positions=[d.qpos[c.rq:c.rq+3].tolist() for c in actors]
    return dict(valid=ok,**stats,palms=[x.tolist() for x in palms],pelvis=positions,separation=float(np.linalg.norm(np.array(positions[0])-np.array(positions[1]))),sideB=side_b),d,actors,idx,targets

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--policy-dir',type=Path,default=POLICY_DIR);p.add_argument('--out',type=Path,default=OUT);a=p.parse_args();t=Teacher(a.policy_dir);rows=[]
    for sep in (.6,.65,.7,.8,.9):
        xml,f=make_pair(a.policy_dir,sep);m=mj.MjModel.from_xml_string(xml)
        for r in (.2,.35,.5):
            report,*_=prepare(m,t,f,.2,r);report.update(resetSeparationM=sep,secondArmRoll=r);rows.append(report);print(json.dumps(report),flush=True)
    a.out.mkdir(parents=True,exist_ok=True);(a.out/'preparation.json').write_text(json.dumps(rows,indent=2,allow_nan=False)+'\n')
if __name__=='__main__':main()
