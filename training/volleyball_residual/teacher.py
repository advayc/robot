"""Frozen official actor; residual architecture never substitutes the model ABI."""
from __future__ import annotations
import json
import numpy as np
import mujoco as mj
import onnx
from onnx.reference import ReferenceEvaluator
from .model import ONNX_SHA, DT, DECIMATION, sha

class Teacher:
    def __init__(self,policy_dir):
        p=policy_dir/"velocity.onnx"
        if sha(p)!=ONNX_SHA:raise ValueError("Unexpected actor digest")
        model=onnx.load(p,load_external_data=False)
        self.weights={x.name:onnx.numpy_helper.to_array(x) for x in model.graph.initializer}
        meta={x.key:x.value for x in model.metadata_props};contract=json.loads((policy_dir/"manifest.json").read_text())
        self.names=meta["joint_names"].split(",")
        self.default=np.array(meta["default_joint_pos"].split(","),dtype=np.float32)
        self.scale=np.array(meta["action_scale"].split(","),dtype=np.float32)
        assert self.names==contract["jointNames"] and np.allclose(self.default,contract["defaultJointPos"]) and np.allclose(self.scale,contract["actionScale"])
        self.kp=np.array(meta["joint_stiffness"].split(","),dtype=float);self.kd=np.array(meta["joint_damping"].split(","),dtype=float)
        ref=ReferenceEvaluator(model)
        for seed in range(8):
            x=np.random.default_rng(seed).normal(0,.1,(1,98)).astype(np.float32)
            np.testing.assert_allclose(self.actor(x),ref.run(None,{"obs":x})[0][0],rtol=1e-5,atol=1e-5)
    def actor(self,obs):
        x=(obs-self.weights["obs_normalizer._mean"])/self.weights["onnx::Div_24"]
        for n in (0,2,4,6):
            x=x@self.weights[f"mlp.{n}.weight"].T+self.weights[f"mlp.{n}.bias"]
            if n<6:x=np.where(x>0,x,np.expm1(np.minimum(0,x)))
        return x.reshape(29)
    def mapping(self,m):
        ids=[m.joint(name).id for name in self.names]
        q=np.asarray(m.jnt_qposadr[ids]);v=np.asarray(m.jnt_dofadr[ids])
        trn=np.array([ids.index(int(m.actuator_trnid[i,0])) for i in range(m.nu)])
        assert m.nu==29 and len(set(trn.tolist()))==29 and np.all(m.actuator_forcelimited)
        np.testing.assert_allclose(m.actuator_gainprm[:,0],self.kp[trn],atol=.002)
        np.testing.assert_allclose(-m.actuator_biasprm[:,2],self.kd[trn],atol=.002)
        return q,v,trn
class Controller:
    def __init__(self,teacher,m):
        self.base=teacher;self.m=m;self.q,self.v,self.trn=teacher.mapping(m)
        assert m.opt.timestep==DT
        self.phase=0.;self.previous=np.zeros(29,np.float32)
        # Deliberately bounded residual in normalized action coordinates.
        self.arm_mask=np.array([1. if ("shoulder" in n or "elbow" in n or "wrist" in n) else 0. for n in teacher.names],dtype=np.float32)
    def observe(self,d,cmd):
        r=np.zeros(9);mj.mju_quat2Mat(r,d.qpos[3:7]);R=r.reshape(3,3)
        self.phase=(self.phase+.02/.6)%1
        gp=[0.,0.] if np.linalg.norm(cmd)<.1 else [np.sin(2*np.pi*self.phase),np.cos(2*np.pi*self.phase)]
        obs=np.concatenate([d.qvel[3:6],R.T@np.array([0,0,-1.]),cmd,gp,d.qpos[self.q]-self.base.default,d.qvel[self.v],self.previous]).astype(np.float32)
        assert obs.shape==(98,) and np.isfinite(obs).all()
        return obs
    def controls(self,d,cmd,residual=None,*,mode="arm"):
        obs=self.observe(d,cmd);base=self.base.actor(obs.reshape(1,98))
        if residual is not None:
            residual=np.asarray(residual,dtype=np.float32)
            if residual.shape!=(29,) or not np.isfinite(residual).all():raise ValueError("Invalid bounded residual")
            if mode not in ("arm","whole"):raise ValueError("Invalid curriculum mode")
            limit=.25 if mode=="arm" else .15
            mask=self.arm_mask if mode=="arm" else np.ones(29,np.float32)
            # Preserve source raw actor output and original scale/offset. The
            # residual is limited by its own explicit simulation contract.
            applied=base+np.clip(residual,-1,1)*limit*mask
        else:applied=base
        self.previous=applied.copy()
        controls=(self.base.default+self.base.scale*applied)[self.trn]
        d.ctrl[:]=controls
        return obs,base,applied
