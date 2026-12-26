"""Bounded loaded multi-step G1 feasibility, physical same-ball custody.

Derive an alternating step from actual recovered foot/root geometry via a
separate kinematic scratch state. Only original position servos drive the
live free-base robots and ball. Predeclared meaningful gate: two supported
steps, each swing foot >40 mm, total live pelvis/ball advance >=70 mm,
strict unchanged bilateral grip, no hidden regrip or ball state writes.
"""
from __future__ import annotations
import argparse,json,hashlib,math
from pathlib import Path
import mujoco as mj
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation
from .g1_basketball_carry_pass import CarryPassCourt,CARRY,XML

class MultiCarryCourt(CarryPassCourt):
    def __init__(self,spacing_offset=.08):
        # Receiver waits farther away during the two-step research; no pass
        # attempted until multi-step physical qualification.
        super().__init__(spacing_offset=spacing_offset,settle_seconds=.6)
        self.scratch=mj.MjData(self.m)
        self.legs=[np.arange(0,6),np.arange(6,12)]
        self.qinds=self.m.jnt_qposadr[self.m.actuator_trnid[:29,0]]
        self.bounds=self.m.actuator_ctrlrange[:29]
    def next_plan(self,*,support_x=1.35,shift=.084,forward_bias=.015,stride=.07,z=.77,lift=.035,swing_time=.32,plant=.35,shifthold=.05,final_bias=.02,loaded_bias=None):
        m,d,k=self.m,self.d,self.scratch;reference=d.qpos.copy();start_feet=d.xpos[self.feet].copy()
        targets=start_feet.copy();midpoint=targets.mean(0);root_yaw=Rotation.from_quat(np.roll(reference[3:7],-1)).as_euler('xyz')[2]
        rotations=[Rotation.from_euler('z',Rotation.from_matrix(d.xmat[b].reshape(3,3)).as_euler('xyz')[2]).as_matrix() for b in self.feet]
        guess=d.ctrl[:29].copy();commands=[];errors=[]
        # Alternating left swing, right stance currently ahead.
        support=midpoint[0]+support_x*(targets[1,0]-midpoint[0]);shift_y=midpoint[1]-shift
        def go(label,root,goals,duration):
            nonlocal guess
            # Scratch-only root and joint state; never write into live d.
            k.qpos[:]=reference;k.qpos[:3]=root;k.qpos[3:7]=np.roll(Rotation.from_euler('z',root_yaw).as_quat(),1)
            q=guess.copy()
            for side in (0,1):
                ids=self.legs[side];qi=self.qinds[ids];goal=goals[side];Rtarget=rotations[side]
                def error(x):
                    k.qpos[qi]=x;mj.mj_kinematics(m,k);R=k.xmat[self.feet[side]].reshape(3,3)
                    return np.r_[10*(k.xpos[self.feet[side]]-goal),Rotation.from_matrix(Rtarget.T@R).as_rotvec(),.002*(x-q[ids])]
                opt=least_squares(error,np.clip(q[ids],self.bounds[ids,0]+1e-7,self.bounds[ids,1]-1e-7),bounds=(self.bounds[ids,0]+1e-7,self.bounds[ids,1]-1e-7),xtol=1e-9,ftol=1e-9,gtol=1e-9,max_nfev=65)
                q[ids]=opt.x;k.qpos[qi]=opt.x
            mj.mj_kinematics(m,k);errors.append(max(float(np.linalg.norm(k.xpos[b]-g)) for b,g in zip(self.feet,goals)))
            commands.append({"stage":label,"ticks":round(duration/.002),"target":q.tolist()});guess=q
        def wait(label,duration):commands.append({"stage":label,"ticks":round(duration/.002),"target":guess.tolist()})
        if loaded_bias is None:
            go('lower',[midpoint[0],midpoint[1],z],targets,1.2);wait('lower-settle',.3)
            go('shift',[support,shift_y,z],targets,1.0);wait('shift-settle',shifthold)
            mid=targets.copy();mid[0]+=np.array([stride*.58,0,lift])
            go('swing-lift',[support+stride*.08,shift_y,z],mid,swing_time)
            end=targets.copy();end[0]+=np.array([stride,0,0]);midend=end.mean(0)
            go('swing-plant',[max(support,midpoint[0]+stride*.35+forward_bias*.5),midpoint[1]-shift*.50,z],end,plant)
            go('center',[midend[0]+forward_bias,midend[1],z],end,.65)
            go('recover',[midend[0]+forward_bias,midend[1],reference[2]],end,.8);wait('recenter-settle',.8)
            go('carry-forward',[midend[0]+final_bias,midend[1],reference[2]],end,1.5);wait('recovered-hold',3.0)
        else:
            # Loaded first-step source uses a backward root-relative bias
            # during loading, swing and initial plant. Unlike unloaded gait,
            # do not chase the forward stance foot while the ball loads torso.
            if not -.07<=loaded_bias<=-.04:raise ValueError("Predeclared loaded re-centering envelope")
            x,y=reference[:2];bias=loaded_bias;sy=y-shift
            go('lower',[x+bias,y,z],targets,1.2);wait('lower-settle',.3)
            go('shift',[x+bias,sy,z],targets,1.0);wait('shift-settle',shifthold)
            mid=targets.copy();mid[0]+=np.array([stride*.58,0,lift])
            go('swing-lift',[x+bias+stride*.10,sy,z],mid,swing_time)
            end=targets.copy();end[0]+=np.array([stride,0,0])
            go('swing-plant',[x+bias+stride*.35,y-shift*.5,z],end,plant)
            go('center',[x+bias+stride*.5,y,z],end,.65)
            go('recover',[x+bias+stride*.5,y,reference[2]],end,.8);wait('recenter-settle',.8)
            go('carry-forward',[x+stride*.5+final_bias,y,reference[2]],end,1.5);wait('recovered-hold',3.0)
        return commands,max(errors)
    def execute(self,commands,*,negative=False):
        m,d=self.m,self.d;limits=self.plan["limits"];hs,anat,floor,other,force,pads=self.contacts();assert len(hs[0])==2 and len(pads[0])==len(pads[1])==8
        rq=d.qpos[:3].copy();bq=d.qpos[72:75].copy();feet0=d.xpos[self.feet].copy();relative=lambda:d.qpos[72:75]-np.mean(d.xpos[self.wrists],axis=0);rel0=relative().copy();a=d.ctrl[:29].copy();receiver=d.ctrl[29:].copy();prev=a.copy()
        ticks=both=anyhold=gap=streak=longest=0;floorcount=forbidden=rec_contact=0;drift=lift=slip=0.;reason="completed";start=float(d.time)
        diag={"peak":np.zeros((2,2)),"endForce":np.zeros((2,2)),"pads":[0,0],"maxExcess":0.,"height":np.full(2,2.),"tilt":np.zeros(2),"valid":True}
        for segment in commands:
            target=a if negative else np.asarray(segment["target"])
            for i in range(segment["ticks"]):
                t=(i+1)/segment["ticks"];f=6*t**5-15*t**4+10*t**3
                d.ctrl[:29]=prev+(target-prev)*f;d.ctrl[29:]=receiver;mj.mj_step(m,d);ticks+=1
                hs,anat,floor,other,force,pads=self.contacts();self.update_diagnostics(diag,force,pads);both+=len(hs[0])==2;anyhold+=len(hs[0])>0;gap=gap+1 if not hs[0] else 0
                floorcount+=floor;forbidden+=other;rec_contact+=anat[1];drift=max(drift,float(np.linalg.norm(relative()-rel0)))
                if segment["stage"].startswith("swing"):
                    stance=pads[0]&self.foot_pads[1];swing=pads[0]&self.foot_pads[0]
                    clear=min(d.geom_xpos[g,2]-m.geom_size[g,0] for g in self.foot_pads[0]);lift=max(lift,float(clear))
                    slip=max(slip,float(np.linalg.norm(d.xpos[self.feet[1],:2]-feet0[1,:2])))
                    streak=streak+1 if stance and not swing and clear>.004 else 0;longest=max(longest,streak)
                    if not stance or slip>=limits["maxStanceSlipDuringSwingM"]:reason="stance-support"
                if not diag["valid"] or floorcount or forbidden or rec_contact or gap>3 or drift>=limits["maxBallRelativeHandDriftM"] or min(d.qpos[2],d.qpos[38])<=limits["minPelvisM"] or max(diag["tilt"])>=limits["maxTiltRad"] or diag["maxExcess"]>1e-6 or not pads[0] or not pads[1]:reason="physical-envelope"
                if reason!="completed":break
            if reason!="completed":break
            prev=target
        valid=bool(diag["valid"] and not any(w.number for w in d.warning));root=float(d.qpos[0]-rq[0]);ball=float(d.qpos[72]-bq[0]);foot=float(d.xpos[self.feet[0],0]-feet0[0,0]);speed=float(np.linalg.norm(d.qvel[:3]))
        ok=bool(valid and reason=="completed" and min(diag["pads"])==8 and len(hs[0])==2 and root>.012 and ball>.012 and foot>.04 and lift>.012 and longest*.002>.18 and both/max(ticks,1)>=.99 and anyhold==ticks and speed<.01)
        return {"success":ok,"valid":valid,"reason":reason,"ticks":ticks,"durationS":ticks*.002,"startTimeS":start,"endTimeS":float(d.time),"rootAdvanceM":root,"ballAdvanceM":ball,"leftFootAdvanceM":foot,"maxSwingClearanceM":lift,"supportedSwingS":longest*.002,"maxStanceSlipM":slip,"maxBallRelativeDriftM":drift,"bothHandsFraction":both/max(ticks,1),"anyHandFraction":anyhold/max(ticks,1),"floorTicks":floorcount,"forbiddenTicks":forbidden,"receiverContactTicks":rec_contact,"minRootHeightM":diag["height"].tolist(),"maxRootTiltRad":diag["tilt"].tolist(),"maxActuatorExcessNm":diag["maxExcess"],"finalPads":diag["pads"],"finalRootSpeedMps":speed}
    def trial(self,args,seed=0,stress=False,negative=False):
        first=super().run(seed,stress=stress,carry_only=True)
        out={"seed":seed,"stress":stress,"negativeNoSecondStep":negative,"first":first,"success":False,"ballRespawns":0}
        if not first["success"]:return out
        commands,error=self.next_plan(**args);out["kinematicFootErrorM"]=error;out["commands"]=commands
        if error>.004:return out
        second=self.execute(commands,negative=negative)
        root=first["carry"]["rootAdvanceM"]+second["rootAdvanceM"];ball=first["carry"]["ballAdvanceM"]+second["ballAdvanceM"];drift=first["carry"]["maxBallRelativeDriftM"]+second["maxBallRelativeDriftM"]
        return {**out,"second":second,"totalRootAdvanceM":root,"totalBallAdvanceM":ball,"conservativeCumulativeGripDriftM":drift,
                "success":bool(second["success"] and root>=.07 and ball>=.07 and drift<.025)}
CONFIGS=[
 {"support_x":1.35,"shift":.084,"forward_bias":.015,"final_bias":.02},
 {"support_x":.9,"shift":.084,"forward_bias":.030,"final_bias":.03},
 {"support_x":1.35,"shift":.074,"forward_bias":.030,"final_bias":.03},
 {"support_x":.9,"shift":.079,"forward_bias":.015,"final_bias":.015},
]
RECENTER=[{"loaded_bias":-.045,"shift":.084,"stride":.07,"final_bias":.015},{"loaded_bias":-.060,"shift":.084,"stride":.07,"final_bias":.015}]
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);p.add_argument("--loaded-recenter",action="store_true");a=p.parse_args()
    configs=RECENTER if a.loaded_recenter else CONFIGS;c=MultiCarryCourt(.10 if a.loaded_recenter else .08);r={"schemaVersion":1,"kind":"native-loaded-alternating-two-step-pilot","modelSha256":hashlib.sha256(XML.read_bytes()).hexdigest(),"carryPolicySha256":hashlib.sha256(CARRY.read_bytes()).hexdigest(),"configs":configs,"receiverSpacingOffsetM":c.spacing_offset,"trials":[]}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    for args in configs:
        q=c.trial(args);r["trials"].append(q);a.out.write_text(json.dumps(r,separators=(",",":"),allow_nan=False)+"\n")
        print(args,"success",q["success"],"second",q.get("second"),"total",[q.get("totalRootAdvanceM"),q.get("totalBallAdvanceM")],flush=True)
