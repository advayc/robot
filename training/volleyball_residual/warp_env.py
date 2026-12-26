"""Real CUDA-only learned teacher + bounded residual court environment.

No CPU fallback, no hardware, no reference clip replay. This first curriculum
is physical directional hand contact; a separate full-over-net gate is measured
but not required to call a contact subtask successful.
"""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import math
import numpy as np
import mujoco as mj
from .model import OUT,POLICY_DIR,DT,DECIMATION,NET_X,RAIL_TOP,HALF_WIDTH,RADIUS
from .teacher import Teacher

class WarpCourt:
    obs_dim=109
    def __init__(self,policy_dir=POLICY_DIR,court_dir=OUT,worlds=32,mode="arm"):
        if not 8<=worlds<=64 or mode not in ("arm","whole"):raise ValueError("Bounded 8–64 CUDA worlds")
        import torch, warp as wp, mujoco_warp as mw
        if not torch.cuda.is_available() or not wp.is_cuda_available():raise RuntimeError("Actual NVIDIA CUDA required; no CPU fallback")
        self.torch,self.wp,self.mw=torch,wp,mw;self.n=worlds;self.mode=mode
        self.device=wp.get_device("cuda:0");self.stream=wp.stream_from_torch(torch.cuda.current_stream("cuda:0"))
        self.teacher=Teacher(policy_dir)
        self.report=json.loads((court_dir/"report.json").read_text())
        xml=court_dir/"court.xml"
        if hashlib.sha256(xml.read_bytes()).hexdigest()!=self.report["derivedModelSha256"]:raise ValueError("Derived court/model hash mismatch")
        self.model=mj.MjModel.from_xml_path(str(xml));self.reset_state=self.report["handContactProbe"]["settledReset"]
        assert self.model.nq==43 and self.model.nv==41 and self.model.nu==29 and self.model.opt.timestep==DT
        self.q,self.v,self.trn=self.teacher.mapping(self.model)
        self.w={k:torch.as_tensor(v,device="cuda",dtype=torch.float32) for k,v in self.teacher.weights.items()}
        self.default=torch.as_tensor(self.teacher.default,device="cuda");self.scale=torch.as_tensor(self.teacher.scale,device="cuda")
        self.q=torch.as_tensor(self.q,device="cuda");self.v=torch.as_tensor(self.v,device="cuda");self.trn=torch.as_tensor(self.trn,device="cuda")
        self.arm=torch.tensor([bool("shoulder" in n or "elbow" in n or "wrist" in n) for n in self.teacher.names],device="cuda")
        self.mask=self.arm if mode=="arm" else torch.ones_like(self.arm);self.limit=.25 if mode=="arm" else .15
        self.hand_id=self.model.geom("right_hand_collision").id;self.hull_id=self.model.geom("right_rubber_hand_contact").id
        self.ball_id=self.model.geom("volleyball").id;self.floor=self.model.geom("floor").id
        self.net_ids=torch.tensor([self.model.geom(n).id for n in ("net_left","net_right","net_top","net_ball_surface")],device="cuda")
        self.wrist=self.model.body("right_wrist_yaw_link").id
        self.force_limits=torch.tensor(np.max(np.abs(self.model.actuator_forcerange),axis=1),device="cuda",dtype=torch.float32)
        with wp.ScopedDevice(self.device),wp.ScopedStream(self.stream):
            self.gm=mw.put_model(self.model)
            self.d=mw.put_data(self.model,mj.MjData(self.model),nworld=worlds,nconmax=256,njmax=1024)
            self.qpos=wp.to_torch(self.d.qpos);self.qvel=wp.to_torch(self.d.qvel);self.ctrl=wp.to_torch(self.d.ctrl)
            self.time=wp.to_torch(self.d.time);self.geom_xpos=wp.to_torch(self.d.geom_xpos);self.forces=wp.to_torch(self.d.actuator_force)
            self.geoms=wp.to_torch(self.d.contact.geom);self.worldids=wp.to_torch(self.d.contact.worldid);self.dist=wp.to_torch(self.d.contact.dist)
            self.nacon=wp.to_torch(self.d.nacon);self.overflow=wp.to_torch(self.d.overflow)
            self.slots=torch.arange(len(self.geoms),device="cuda")
        self.meta=dict(device=torch.cuda.get_device_name(0),mujoco=mj.__version__,warp=wp.__version__,physicsDt=DT,policyDt=DT*DECIMATION,
                       worlds=worlds,residualMode=mode,residualLimit=self.limit,teacherSha256=self.report["onnxSha256"],modelSha256=self.report["derivedModelSha256"])
    def zeros(self):return self.torch.zeros(self.n,device="cuda")
    def flags(self):return self.torch.zeros(self.n,dtype=self.torch.bool,device="cuda")
    def tensor(self,v):return self.torch.tensor(v,dtype=self.torch.float32,device="cuda")
    def reset(self,contexts):
        """Contexts (x,z,vy) initialize lateral incoming ball once at reset."""
        t=self.torch
        if len(contexts)!=self.n:raise ValueError("Wrong number of contexts")
        ctx=self.tensor(contexts)
        assert ctx.shape==(self.n,3) and (ctx[:,0].abs()<=.05).all() and (ctx[:,1]>=.1).all() and (ctx[:,1]<=.2).all() and (ctx[:,2]>=1.).all() and (ctx[:,2]<=1.4).all()
        r=self.reset_state
        with self.wp.ScopedDevice(self.device),self.wp.ScopedStream(self.stream):
            self.qpos.copy_(self.tensor(r["qpos"]).expand(self.n,-1));self.qvel.copy_(self.tensor(r["qvel"]).expand(self.n,-1))
            self.ctrl.copy_(self.tensor(r["ctrl"]).expand(self.n,-1));self.time.zero_()
            o=self.tensor(r["rightHandCenter"]);self.qpos[:,36]=o[0]+ctx[:,0];self.qpos[:,37]=o[1]-.35;self.qpos[:,38]=o[2]+ctx[:,1]
            self.qpos[:,39:43]=self.tensor([1,0,0,0]);self.qvel[:,35:]=0;self.qvel[:,36]=ctx[:,2]
            self.mw.forward(self.gm,self.d)
            self.wp.synchronize_stream(self.stream)
        self.prev=self.tensor(r["previousAction"]).expand(self.n,-1).clone()
        self.steps=0;self.tick=0;self.contact=self.flags();self.bad=self.flags();self.cross=self.flags();self.land=self.flags();self.valid=~self.flags();self.fell=self.flags()
        self.first_hand=t.full((self.n,),-1,device="cuda",dtype=t.int32)
        self.out_vel=t.full((self.n,3),float("nan"),device="cuda")
        self.old=self.qpos[:,36:39].clone();self.max_tilt=self.zeros();self.min_z=self.qpos[:,2].clone();self.maxforce=self.zeros()
        self.goal_count=self.flags()
        self.valid&=~self.contact_flags()[0]  # explicit initial no-overlap gate
        return self.observe()
    def rotation(self,q):
        t=self.torch;w,x,y,z=q.unbind(1)
        return t.stack((1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)),1).reshape(-1,3,3)
    def observe(self):
        t=self.torch;R=self.rotation(self.qpos[:,3:7]);rot=R.transpose(1,2)
        gravity=t.einsum("nij,j->ni",rot,self.tensor([0,0,-1.]))
        base=t.cat((self.qvel[:,3:6],gravity,t.zeros((self.n,5),device="cuda"),
                    self.qpos[:,self.q]-self.default,self.qvel[:,self.v],self.prev),dim=1)
        assert base.shape==(self.n,98)
        rel=lambda x:t.bmm(rot,x[:,:,None])[:,:,0]
        extra=t.cat((rel(self.qpos[:,36:39]-self.qpos[:,:3]),rel(self.qvel[:,35:38]),
                     rel(self.qpos[:,36:39]-self.geom_xpos[:,self.hand_id]),t.full((self.n,1),self.tick*DT/2.4,device="cuda"),self.contact.float()[:,None]),1)
        return t.cat((base,extra),1)
    def frozen(self,obs):
        x=(obs[:,:98]-self.w["obs_normalizer._mean"])/self.w["onnx::Div_24"]
        for n in (0,2,4,6):
            x=x@self.w[f"mlp.{n}.weight"].T+self.w[f"mlp.{n}.bias"]
            if n<6:x=self.torch.nn.functional.elu(x)
        return x
    def contact_flags(self):
        t=self.torch;a,b=self.geoms[:,0],self.geoms[:,1];w=self.worldids.long()
        packed=(self.slots<self.nacon.reshape(-1)[0])&(self.dist<=0)&(w>=0)&(w<self.n)
        ball=packed&((a==self.ball_id)|(b==self.ball_id));other=t.where(a==self.ball_id,b,a)
        hand=ball&((other==self.hand_id)|(other==self.hull_id))
        floor=ball&(other==self.floor);net=ball&(other[:,None]==self.net_ids).any(1)
        bad=ball&~(hand|floor|net)
        def gather(mask):
            v=t.zeros(self.n,dtype=t.int32,device="cuda")
            v.scatter_add_(0,w.clamp(0,self.n-1),mask.to(t.int32))
            return v>0
        return [gather(m) for m in (ball,hand,floor,net,bad)]
    def step(self,residual):
        t=self.torch
        if residual.shape!=(self.n,29) or not t.isfinite(residual).all():raise ValueError("Invalid residual")
        obs=self.observe()
        base=self.frozen(obs)
        # Raw bounded normalized correction, not a replacement policy.
        applied=base+residual.clamp(-1,1)*self.limit*self.mask
        self.prev=applied.detach();self.ctrl.copy_((self.default+self.scale*applied)[:,self.trn])
        reward=self.zeros()
        with self.wp.ScopedDevice(self.device),self.wp.ScopedStream(self.stream):
            for _ in range(DECIMATION):
                self.mw.step(self.gm,self.d);self.tick+=1
                all_ball,hand,floor,net,other=self.contact_flags()
                finite=t.isfinite(self.qpos).all(1)&t.isfinite(self.qvel).all(1)&t.isfinite(self.forces).all(1)
                elapsed=(self.time-self.tick*DT).abs()<.001
                self.valid&=finite&elapsed&~self.overflow.reshape(-1).bool().any()&(self.nacon.reshape(-1)[0]<=len(self.geoms))
                z=self.qpos[:,2];tilt=2*t.asin(self.qpos[:,4:6].norm(dim=1).clamp(0,1))
                force=(self.forces.abs()/self.force_limits).amax(1)
                self.min_z=t.minimum(self.min_z,z);self.max_tilt=t.maximum(self.max_tilt,tilt);self.maxforce=t.maximum(self.maxforce,force)
                fail=(z<.65)|(tilt>.25)|(self.qpos[:,0]>NET_X-.12)|(force>1.0001)
                newfall=fail&~self.fell;self.fell|=fail
                active=self.valid&~self.fell
                # Hand touch must precede any floor/net/other contact.
                before_bad=(floor|net|other)&~self.contact
                self.bad|=before_bad
                new=hand&~self.contact&~self.bad&active
                self.first_hand=t.where(new,t.full_like(self.first_hand,self.tick),self.first_hand);self.contact|=new
                reward+=new.float()*1.0-newfall.float()*5.
                sample=self.contact&(self.tick==self.first_hand+8)&active
                self.out_vel=t.where(sample[:,None],self.qvel[:,35:38],self.out_vel)
                # Dense directional output shaping; independent gate stays fixed.
                vx,vz=self.qvel[:,35],self.qvel[:,37]
                reward+=sample.float()*(vx.clamp(-2.,2.)*.5+vz.clamp(-2.,2.)*.25)
                p=self.qpos[:,36:39]
                cross=(self.old[:,0]<NET_X)&(p[:,0]>=NET_X)&self.contact&~self.cross&~self.bad&~net&~floor&active
                frac=(NET_X-self.old[:,0])/(p[:,0]-self.old[:,0]).clamp_min(1e-9);at=self.old+frac[:,None]*(p-self.old)
                clear=cross&(at[:,2]>RAIL_TOP+RADIUS)&(at[:,1].abs()<HALF_WIDTH-RADIUS)
                self.cross|=clear;reward+=clear.float()*3.
                # Any first floor event terminates the sport landing gate; no
                # post-bounce crossing or net fault counts as a clean pass.
                first_floor=floor&~self.goal_count;self.goal_count|=floor
                land=first_floor&self.cross&~self.bad&~net&(p[:,0]>NET_X+.15)&(p[:,0]<NET_X+4.5)&(p[:,1].abs()<HALF_WIDTH)&active
                self.land|=land;reward+=land.float()*5.
                self.bad|=net | other | (first_floor&~self.cross)
                self.old=p.clone()
        self.steps+=1
        prox=(self.qpos[:,36:39]-self.geom_xpos[:,self.hand_id]).norm(dim=1)
        reward-=~self.contact *prox.clamp(max=1.)*.015
        reward-=residual.square().mean(1)*.03
        reward=t.where(self.valid,reward,t.full_like(reward,-10.))
        return self.observe(),reward,self.fell|~self.valid
    def metrics(self):
        t=self.torch;recovered=self.valid&~self.fell&(self.min_z>.65)&(self.max_tilt<.25)&(self.maxforce<=1.0001)
        # Directional contact is a subskill, explicitly not above-net success.
        direction=self.contact&t.isfinite(self.out_vel).all(1)&(self.out_vel[:,0]>.25)&(self.out_vel[:,2]>-.3)&recovered
        sport=self.land&recovered
        return dict(valid=self.valid.detach().cpu().tolist(),recovered=recovered.detach().cpu().tolist(),
                    handContact=self.contact.detach().cpu().tolist(),firstHandTick=self.first_hand.detach().cpu().tolist(),
                    exitVelocity=self.out_vel.detach().cpu().numpy(),directionalTouch=direction.detach().cpu().tolist(),
                    overNet=self.cross.detach().cpu().tolist(),sportSuccess=sport.detach().cpu().tolist(),
                    minHeightM=self.min_z.detach().cpu().tolist(),maxTiltRad=self.max_tilt.detach().cpu().tolist(),peakForceFraction=self.maxforce.detach().cpu().tolist())
