"""Opt-in CUDA-only batched G1 layup physics, using the actual official G1 model.

No CPU fallback. GPU uses original force-limited position servos and free ball,
same score/upright gates, and measured contacts. Native simulator remains the
reference; GPU float precision may change a contact outcome. No CUDA result is
implied by importing or constructing this source.
"""
from __future__ import annotations
import math
import hashlib
import mujoco as mj
import numpy as np
from .g1_basketball import XML

BATCH_MAX=32


def number_or_none(x):
    return float(x) if math.isfinite(x) else None


class WarpHumanoid:
    def __init__(self,max_worlds=BATCH_MAX):
        if type(max_worlds) is not int or not 1<=max_worlds<=64:
            raise ValueError("CUDA world budget must be 1–64")
        try:
            import torch
            import warp as wp
            import mujoco_warp as mjw
        except ImportError as exc:
            raise RuntimeError("Install requirements-humanoid-sports-warp.txt and CUDA PyTorch; no fallback") from exc
        if not torch.cuda.is_available() or not wp.is_cuda_available():
            raise RuntimeError("CUDA G1 physics requires an actual NVIDIA GPU; no CPU fallback")
        self.torch,self.wp,self.mjw=torch,wp,mjw
        self.max_worlds=max_worlds
        self.device=wp.get_device("cuda:0")
        self.stream=wp.stream_from_torch(torch.cuda.current_stream("cuda:0"))
        self.model=mj.MjModel.from_xml_path(str(XML))
        self.digest=hashlib.sha256(XML.read_bytes()).hexdigest()
        self.ball=self.model.geom("sports_ball").id
        self.hands=[self.model.geom(side+"_rubber_hand_contact").id for side in ("left","right")]
        self.floor=self.model.geom("floor").id
        self.pads=[self.model.geom(f"{s}_contact_{i}").id for s in ("left","right") for i in range(4)]
        self._metadata={"backend":"cuda-mujoco-warp","mujoco":mj.__version__,"warp":wp.__version__,
                        "torch":torch.__version__,"device":torch.cuda.get_device_name(0),
                        "maxBatchWorlds":max_worlds,"timeToleranceSeconds":.001,
                        "handNormalForceDiagnostic":"not exported by CUDA backend; actual contact pairs used"}
        with wp.ScopedDevice(self.device),wp.ScopedStream(self.stream):
            self.gpu_model=mjw.put_model(self.model)

    @property
    def metadata(self):
        return self._metadata

    def batch(self,jobs):
        jobs=list(jobs);out=[]
        for c,ctx in jobs:
            if c["modelSha256"]!=self.digest or c["timestep"]!=self.model.opt.timestep:
                raise ValueError("CUDA controller/model mismatch")
            if c["controller"].get("ankleFeedback") is not None:
                raise ValueError("Unknown controller feedback contract")
            for key in ("ctrl",):
                a=np.asarray(c["initial"][key])
                if a.shape!=(self.model.nu,) or not np.isfinite(a).all():
                    raise ValueError("Invalid G1 reset controls")
            for a in (c["initial"]["ctrl"],c["controller"]["swingCtrl"],c["controller"]["recoveryCtrl"]):
                a=np.asarray(a)
                if a.shape!=(self.model.nu,) or not np.isfinite(a).all() or np.any(
                    a<self.model.actuator_ctrlrange[:,0]) or np.any(a>self.model.actuator_ctrlrange[:,1]):
                    raise ValueError("G1 actuator bound exceeded")
        for i in range(0,len(jobs),self.max_worlds):
            out.extend(self._batch(jobs[i:i+self.max_worlds]))
        return out

    def _batch(self,jobs):
        torch,wp,mjw=self.torch,self.wp,self.mjw
        n=len(jobs)
        ref=jobs[0][0]
        # Same immutable scoring and time horizon in all worlds.
        for c,_ in jobs:
            for key in ("scoreGate","upright","timeoutSeconds"):
                if c[key]!=ref[key]:
                    raise ValueError("Batch requires identical physical task gates")
            if (c["controller"]["holdSeconds"]!=ref["controller"]["holdSeconds"] or
                c["controller"]["recoveryStartSeconds"]!=ref["controller"]["recoveryStartSeconds"] or
                c["controller"]["recoverySeconds"]!=ref["controller"]["recoverySeconds"]):
                raise ValueError("Batch requires identical hold/recovery times")
        gate,up=ref["scoreGate"],ref["upright"]
        hold=ref["controller"]["holdSeconds"]
        dt=ref["timestep"];steps=round(ref["timeoutSeconds"]/dt)
        with wp.ScopedDevice(self.device),wp.ScopedStream(self.stream):
            d=mjw.put_data(self.model,mj.MjData(self.model),nworld=n,nconmax=256,njmax=1024)
            qpos=wp.to_torch(d.qpos);qvel=wp.to_torch(d.qvel);ctrl=wp.to_torch(d.ctrl)
            elapsed=wp.to_torch(d.time)
            def tensor(x):
                return torch.tensor(x,dtype=torch.float32,device="cuda")
            qp=np.asarray([c["initial"]["qpos"] for c,_ in jobs])
            qp[:,36]+=np.array([ctx.get("dx",0.) for _,ctx in jobs])
            qp[:,38]+=np.array([ctx.get("dz",0.) for _,ctx in jobs])
            qpos.copy_(tensor(qp));qvel.copy_(tensor([c["initial"]["qvel"] for c,_ in jobs]))
            pre=tensor([c["initial"]["ctrl"] for c,_ in jobs])
            swing=tensor([c["controller"]["swingCtrl"] for c,_ in jobs])
            ready=tensor([c["controller"]["recoveryCtrl"] for c,_ in jobs])
            duration=tensor([c["controller"]["swingSeconds"]+ctx.get("swing_delta",0.) for c,ctx in jobs])
            if bool((duration<=0).any().item()):
                raise ValueError("Nonpositive swing duration")
            ctrl.copy_(pre);mjw.forward(self.gpu_model,d)
            geoms=wp.to_torch(d.contact.geom)
            worlds=wp.to_torch(d.contact.worldid)
            penetration=wp.to_torch(d.contact.dist)
            nacon=wp.to_torch(d.nacon)
            overflow=wp.to_torch(d.overflow)
            slots=torch.arange(len(geoms),device="cuda")
            def flags(shape=(n,)):
                return torch.zeros(shape,dtype=torch.bool,device="cuda")
            def zeros():
                return torch.zeros(n,device="cuda")
            def missing():
                return torch.full((n,),float("nan"),device="cuda")
            done,scored,crossed=flags(),flags(),flags()
            valid=~done
            seen=flags((n,2));last=missing();first=missing()
            cross_x,cross_y,cross_offset,cross_time,cross_gap=[missing() for _ in range(5)]
            cross_both=flags()
            hold_both,hold_steps=zeros(),zeros()
            prev=qpos[:,36:39].clone();peak=prev[:,2].clone()
            minimum_height=qpos[:,2].clone();maximum_tilt=zeros()
            end_height=qpos[:,2].clone();end_tilt=zeros();end_speed=zeros();end_pads=zeros();end_time=zeros()
            center=tensor(gate["hoopCenter"][:2])
            contact_ids=tensor(self.hands+self.pads).long()
            opposing=tensor([self.ball]*2+[self.floor]*len(self.pads)).long()

            for i in range(steps):
                t=i*dt
                s=(torch.full_like(duration,t-hold)/duration).clamp(0.,1.)
                s1=(s*s*(3.-2.*s))[:,None]
                v=np.clip((t-ref["controller"]["recoveryStartSeconds"])/ref["controller"]["recoverySeconds"],0.,1.)
                s2=float(v*v*(3.-2.*v))
                ctrl.copy_((pre+(swing-pre)*s1)*(1.-s2)+ready*s2)
                mjw.step(self.gpu_model,d)
                good=torch.isfinite(qpos).all(1)&torch.isfinite(qvel).all(1)
                good&=(elapsed-(i+1)*dt).abs()<.001
                good&=~overflow.reshape(-1).bool().any()
                good&=nacon.reshape(-1)[0]<=len(geoms)
                running=~done&good
                valid&=good|done
                world=worlds.long()
                packed=(slots<nacon.reshape(-1)[0])&(penetration<=0)&(world>=0)&(world<n)
                a,b=geoms[:,0,None],geoms[:,1,None]
                pairs=packed[:,None]&(((a==contact_ids)&(b==opposing))|((b==contact_ids)&(a==opposing)))
                counts=torch.zeros((n,len(contact_ids)),dtype=torch.int32,device="cuda")
                counts.scatter_add_(0,world.clamp(0,n-1)[:,None].expand(-1,len(contact_ids)),pairs.to(torch.int32))
                touching=counts>0
                hands=touching[:,:2] & running[:,None]
                both=hands.all(1);anyhand=hands.any(1)
                if t<hold:
                    hold_both+=both.to(torch.float32)
                    hold_steps+=running.to(torch.float32)
                else:
                    seen|=hands
                    first=torch.where(anyhand&torch.isnan(first),elapsed,first)
                    last=torch.where(anyhand,elapsed,last)
                    pos=qpos[:,36:39]
                    new=running&~crossed&(prev[:,2]>gate["hoopCenter"][2])&(pos[:,2]<=gate["hoopCenter"][2])
                    f=(prev[:,2]-gate["hoopCenter"][2])/(prev[:,2]-pos[:,2]).clamp_min(1e-12)
                    xy=prev[:,:2]+f[:,None]*(pos[:,:2]-prev[:,:2])
                    offset=torch.linalg.vector_norm(xy-center,dim=1)
                    gap=elapsed-last
                    cross_x=torch.where(new,xy[:,0],cross_x)
                    cross_y=torch.where(new,xy[:,1],cross_y)
                    cross_offset=torch.where(new,offset,cross_offset)
                    cross_time=torch.where(new,elapsed,cross_time)
                    cross_gap=torch.where(new,gap,cross_gap)
                    cross_both|=new&seen.all(1)
                    scored|=new&seen.all(1)&(gap>gate["minReleasedSeconds"])&(offset<=gate["clearanceRadius"])
                    crossed|=new
                pos=qpos[:,36:39]
                tilt=2*torch.acos(qpos[:,3].abs().clamp(0.,1.))
                peak=torch.where(running,torch.maximum(peak,pos[:,2]),peak)
                minimum_height=torch.where(running,torch.minimum(minimum_height,qpos[:,2]),minimum_height)
                maximum_tilt=torch.where(running,torch.maximum(maximum_tilt,tilt),maximum_tilt)
                end_height=torch.where(running,qpos[:,2],end_height)
                end_tilt=torch.where(running,tilt,end_tilt)
                end_speed=torch.where(running,torch.linalg.vector_norm(qvel[:,:6],dim=1),end_speed)
                end_pads=torch.where(running,touching[:,2:].sum(1),end_pads)
                end_time=torch.where(running,elapsed,end_time)
                done|=~good|(qpos[:,2]<.45)
                prev.copy_(pos)
                if i%32==0 and done.all().item():
                    break
            recovered=valid&(end_height>=up["minRootHeight"])&(end_tilt<=up["maxRootTilt"])&(
                end_speed<=up["maxRootSpeed"])&(end_pads>=up["minFootPads"])&(
                end_time>=ref["timeoutSeconds"]-.001)
            fields=[valid,seen.all(1),scored&valid,recovered,hold_both/hold_steps.clamp_min(1),
                    crossed,cross_x,cross_y,cross_offset,cross_time,cross_gap,cross_both,
                    first,peak,minimum_height,maximum_tilt,end_height,end_tilt,end_speed,end_pads,end_time]
            raw=[field.cpu().numpy() for field in fields]
            out=[]
            for (_,ctx),row in zip(jobs,zip(*raw)):
                (v,b,s,r,h,cr,x,y,offset,ct,gap,cross_seen,fc,p,mh,mt,eh,et,es,ep,elapsed_end)=row
                crossing={"xy":[float(x),float(y)],"offsetM":float(offset),"timeSeconds":float(ct),
                          "secondsSinceContact":number_or_none(gap),"bothHandsBeforeCrossing":bool(cross_seen)} if cr else None
                out.append({"resetBallDx":ctx.get("dx",0.),"resetBallDz":ctx.get("dz",0.),
                    "swingDurationDelta":ctx.get("swing_delta",0.),"valid":bool(v),"bothHands":bool(b),
                    "scored":bool(s),"recovered":bool(r),"holdBothFraction":float(h),
                    "crossing":crossing,"firstHandContactSeconds":number_or_none(fc),
                    "peakBallHeightM":float(p),"peakHandNormalForceN":None,
                    "minimumRootHeightM":float(mh),"maximumRootTiltRad":float(mt),
                    "finalRootHeightM":float(eh),"finalRootTiltRad":float(et),
                    "finalRootSpeed":float(es),"finalFootPads":int(ep),"elapsedSeconds":float(elapsed_end)})
            return out
