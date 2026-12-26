"""Verify actual licensed teacher on the expanded court before residual training."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import mujoco as mj
import numpy as np
from .model import build,POLICY_DIR,OUT,MODEL_SHA,ONNX_SHA,HULL_SHA,DT,DECIMATION,RADIUS,MASS,PARK,NET_X,RAIL_TOP
from .teacher import Teacher,Controller

COMMANDS=((0.,0.,0.),(.5,0.,0.),(1.,0.,0.),(0.,.4,0.),(.3,0.,.8),(-.3,0.,0.))
def probe_drop(m):
 d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0)
 d.qpos[36:39]=[2.8,3.2,1.105];d.qvel[35:]=0;mj.mj_forward(m,d)
 floor=m.geom("floor").id;ball=m.geom("volleyball").id;first=last=0;peak=peak_force=0.;samples=[]
 for step in range(1,501):
  mj.mj_step(m,d);touch=False
  for i,ct in enumerate(d.contact):
   if set(ct.geom)=={ball,floor} and ct.dist<=0:
    touch=True;f=np.zeros(6);mj.mj_contactForce(m,d,i,f);peak_force=max(peak_force,float(f[0]))
  if touch:first=first or step;last=step
  elif not first:samples.append((step*DT,float(d.qvel[37])))
  else:
   peak=max(peak,float(d.qpos[38])-RADIUS)
   if d.qvel[37]<0:break
 accel=float(np.polyfit(np.array(samples)[:,0],np.array(samples)[:,1],1)[0])
 assert abs(accel+9.81)<.02 and .60<=peak<=.66 and not d.warning.number.any()
 return dict(reboundM=peak,peakSampledNormalForceN=peak_force,firstContactStep=first,lastContactStep=last,
             gravityMps2=accel,reboundTargetMatched=True,forceTargetMatched=387.5<=peak_force<=402.5)
def probe_hand(model,teacher):
    # Standing teacher is not ball-aware. Set a passive drop once after an
    # off-episode standing settle to verify physical hand collision geometry.
    d=mj.MjData(model);mj.mj_resetDataKeyframe(model,d,0);ctrl=Controller(teacher,model)
    zero=np.zeros(3,np.float32)
    for _ in range(150):
        ctrl.controls(d,zero)
        for _ in range(4):mj.mj_step(model,d)
    q=d.qpos.copy();v=d.qvel.copy();last=d.ctrl.copy();phase=ctrl.phase;history=ctrl.previous.copy()
    ball=model.geom("volleyball").id
    hand=model.geom("right_rubber_hand_contact").id
    origin=d.geom_xpos[hand].copy()
    results=[]
    for dx,dy,dz,vy in ((0.,0.,.24,0.),(0.,-.35,.15,1.2),(.025,-.35,.15,1.2),(-.025,-.35,.15,1.2),(0.,-.35,.12,1.2),(0.,-.35,.18,1.2)):
        d=mj.MjData(model);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=last
        d.qpos[36:39]=origin+[dx,dy,dz];d.qpos[39:43]=[1,0,0,0];d.qvel[35:]=[0,vy,0,0,0,0];mj.mj_forward(model,d)
        initial_overlap=any(ball in ct.geom and ct.dist<=0 for ct in d.contact)
        ctrl=Controller(teacher,model);ctrl.phase=phase;ctrl.previous=history.copy();first={};first_hand=None;out_vel=None
        for tick in range(200):
            if tick%4==0:ctrl.controls(d,zero)
            mj.mj_step(model,d)
            for ct in d.contact:
                if ball in ct.geom and ct.dist<=0:
                    g=int(ct.geom[0] if ct.geom[1]==ball else ct.geom[1]);name=model.geom(g).name or f"unnamed-{g}";first.setdefault(name,tick+1)
                    if name in ("right_hand_collision","right_rubber_hand_contact") and first_hand is None:first_hand=tick+1
            if first_hand and tick+1==first_hand+8:out_vel=d.qvel[35:38].tolist()
        results.append(dict(resetOffsetM=[dx,dy,dz],resetVelocityMps=[0,vy,0],initialOverlap=initial_overlap,firstContacts=first,outVelocityMps=out_vel,actualHullTouch="right_rubber_hand_contact" in first,actualOriginalHandTouch="right_hand_collision" in first,valid=not bool(d.warning.number.any())))
    print("HAND PROBE",json.dumps(results),flush=True)
    assert any((r["actualHullTouch"] or r["actualOriginalHandTouch"]) and not r["initialOverlap"] and r["valid"] for r in results)
    return dict(scope="Physical hand collision probe only. Standing teacher is not ball-aware.",trials=results,
                settledReset=dict(qpos=q.tolist(),qvel=v.tolist(),ctrl=last.tolist(),teacherPhase=phase,previousAction=history.tolist(),rightHandCenter=origin.tolist()))

def probe_net(model):
    d=mj.MjData(model);mj.mj_resetDataKeyframe(model,d,0)
    d.qpos[36:39]=[NET_X-.25,1.7,1.2];d.qvel[35:]=[1.5,0,0,0,0,0];mj.mj_forward(model,d)
    ball=model.geom("volleyball").id;net=model.geom("net_ball_surface").id
    for step in range(1,100):
        mj.mj_step(model,d)
        if any(set(ct.geom)=={ball,net} and ct.dist<=0 for ct in d.contact):
            assert d.qpos[36]<NET_X
            return dict(step=step,position=d.qpos[36:39].tolist())
    raise RuntimeError("Low ball did not hit physical net")

def trace(m,teacher,command):
 d=mj.MjData(m);mj.mj_resetDataKeyframe(m,d,0);ctrl=Controller(teacher,m)
 root=[];actions=[];maxforce=0.;tilt=0.;height=2.;ball_contact_robot=False
 ball=m.geom("volleyball").id if m.nq==43 else -1
 cmd=np.array(command,np.float32)
 for i in range(400):
  obs,base,applied=ctrl.controls(d,cmd);actions.append(applied.tolist())
  for _ in range(DECIMATION):
   mj.mj_step(m,d)
   assert np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and not d.warning.number.any()
   maxforce=max(maxforce,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
   if ball>=0:
    for ct in d.contact:
     if ball in ct.geom:
      other=int(ct.geom[0] if ct.geom[1]==ball else ct.geom[1])
      if m.geom_bodyid[other]>0 and other!=ball:ball_contact_robot=True
  tilt=max(tilt,float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))));height=min(height,float(d.qpos[2]))
  root.append(d.qpos[:36].tolist())
 assert height>.65 and tilt<.2 and maxforce<=1.000001 and not ball_contact_robot and abs(d.time-8)<1e-8
 return np.array(root),np.array(actions),dict(command=list(command),seconds=float(d.time),minHeightM=height,maxTiltRad=tilt,peakForceFraction=maxforce,ballContactRobot=ball_contact_robot,endQpos=d.qpos[:36].tolist())
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument("--policy-dir",type=Path,default=POLICY_DIR);p.add_argument("--out",type=Path,default=OUT);a=p.parse_args()
 xml=build(a.policy_dir);base=mj.MjModel.from_xml_path(str(a.policy_dir/"physics.xml"));sports=mj.MjModel.from_xml_string(xml)
 assert (sports.nq,sports.nv,sports.nu,sports.neq)==(43,41,29,0)
 # Verify every original relevant dynamic field is preserved.
 for f in ("qpos0","dof_armature","dof_damping","dof_frictionloss","jnt_range","jnt_axis","jnt_pos","jnt_type","actuator_gainprm","actuator_biasprm","actuator_forcerange","actuator_ctrlrange","actuator_trnid","body_mass","body_inertia"):
  x=np.asarray(getattr(base,f));y=np.asarray(getattr(sports,f))
  sub=y[tuple(slice(0,n) for n in x.shape)]
  assert np.array_equal(x,sub),f
 # Geom order changes when ball-only hulls are attached. Compare every
 # named original collision geom's exact body/local shape/mask/material.
 geom_fields=("geom_type","geom_bodyid","geom_pos","geom_quat","geom_size","geom_contype","geom_conaffinity","geom_friction","geom_solref","geom_solimp","geom_condim","geom_priority")
 for i in range(base.ngeom):
  name=base.geom(i).name
  assert name,"Expected named compact source collision geometry"
  j=sports.geom(name).id
  for f in geom_fields:assert np.array_equal(getattr(base,f)[i],getattr(sports,f)[j]),(name,f)
 t=Teacher(a.policy_dir);results=[]
 for cmd in COMMANDS:
  x,xa,old=trace(base,t,cmd);y,ya,new=trace(sports,t,cmd)
  err=float(np.max(np.abs(x-y)));action_err=float(np.max(np.abs(xa-ya)))
  assert err<1e-6 and action_err<1e-5,(cmd,err,action_err)
  results.append(dict(command=list(cmd),maxRobotQposError=err,maxActionError=action_err,expanded=new))
  print(results[-1],flush=True)
 drop=probe_drop(sports);hand_probe=probe_hand(sports,t);net_probe=probe_net(sports)
 report=dict(schemaVersion=1,kind="official-g1-volleyball-frozen-base",baseModelSha256=MODEL_SHA,
   onnxSha256=ONNX_SHA,hullSha256=HULL_SHA,derivedModelSha256=hashlib.sha256(xml.encode()).hexdigest(),
   physicsDt=DT,policyDt=DT*DECIMATION,obsDim=98,actuatorCount=29,ballMassKg=MASS,ballRadiusM=RADIUS,
   drop=drop,handContactProbe=hand_probe,lowNetContactProbe=net_probe,parkedBall=PARK,nativeBaseline=results,residualLimits=dict(arm=.25,whole=.15),
   scope="Frozen licensed velocity actor parity on expanded court; NO ball-aware policy, spike or sport success yet.")
 a.out.mkdir(parents=True,exist_ok=True);(a.out/"court.xml").write_text(xml);(a.out/"report.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
 print(json.dumps(drop))
if __name__=="__main__":main()
