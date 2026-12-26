"""Optional real CUDA-batched evaluation/training for regulation-ball G1 dribbling.

Uses the same original model, fixed physical reset, controller, actual contact
and terminal gates as g1_dribble_curriculum. Warp float32 may disagree with
native; report all pairs. No CPU fallback, no mid-episode ball replacement.
The CPU Jacobian/contact-force API was verified independently; actual GPU
execution requires a separately selected NVIDIA runtime.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import time
from pathlib import Path
import numpy as np
import mujoco as mj
from .g1_dribble_curriculum import (Court,XML,ARM,HIGH,LOW,FEED,CALIBRATED,LOWER,UPPER,TRAIN_SEEDS,HOLDOUT_SEEDS,summary)
from .warp_step_capture import capture_physics_step


class WarpCourt:
    def __init__(self,court,max_worlds=16,step_mode="eager"):
        if not 1<=max_worlds<=32 or step_mode not in ("eager","graph"):
            raise ValueError("Bounded CUDA batch 1–32, eager or graph")
        try:
            import torch
            import warp as wp
            import mujoco_warp as mw
        except ImportError as exc:raise RuntimeError("Install CUDA PyTorch and MuJoCo Warp; no fallback") from exc
        if not torch.cuda.is_available() or not wp.is_cuda_available():
            raise RuntimeError("Requires actual NVIDIA CUDA; no CPU fallback")
        self.court=court;self.torch,self.wp,self.mw=torch,wp,mw;self.max_worlds=max_worlds;self.step_mode=step_mode
        self.device=wp.get_device("cuda:0");self.stream=wp.stream_from_torch(torch.cuda.current_stream("cuda:0"))
        self.metadata={"device":torch.cuda.get_device_name(0),"backend":"CUDA MuJoCo Warp",
            "versions":{"mujoco":mj.__version__,"warp":wp.__version__,"torch":torch.__version__},
            "stepMode":step_mode,"batches":[]}
        with wp.ScopedDevice(self.device),wp.ScopedStream(self.stream):
            self.gm=mw.put_model(court.m);wp.synchronize_stream(self.stream)

    def batch(self,jobs,seconds=2.6):
        jobs=[tuple(j)+(None,False) if len(j)==3 else tuple(j)+(False,) if len(j)==4 else tuple(j) for j in jobs];rows=[]
        if any(len(j)!=5 for j in jobs):raise ValueError("Expected parameters, seed, neutral, optional stage2 and stress")
        for i in range(0,len(jobs),self.max_worlds):rows.extend(self._batch(jobs[i:i+self.max_worlds],seconds))
        return rows

    def _batch(self,jobs,seconds):
        torch,wp,mw=self.torch,self.wp,self.mw
        c=self.court;m=c.m;n=len(jobs);steps=round(seconds/.002)
        parameters=np.stack([np.asarray(p,float) for p,_,_,_,_ in jobs])
        if parameters.shape!=(n,8) or not np.isfinite(parameters).all() or (parameters<LOWER).any() or (parameters>UPPER).any():
            raise ValueError("Controller outside bounded envelope")
        initial_positions=[];initial_velocities=[]
        stage2_rows=[];stage2_enabled=[]
        for p,seed,_,stage2,stress in jobs:
            rng=np.random.default_rng(seed);jitter=rng.uniform(-.012 if stress else -.006,.012 if stress else .006,3)
            initial_positions.append(np.r_[c.base_hand[:2]+FEED+jitter[:2],.32+jitter[2]])
            initial_velocities.append([0.,0.,2.8+rng.uniform(-.16 if stress else -.08,.16 if stress else .08)])
            stage2_enabled.append(stage2 is not None)
            q=np.r_[p,[0.,0.,0.,.24,.20,.5]] if stage2 is None else np.asarray(stage2,float)
            if q.shape!=(14,) or not np.isfinite(q).all() or (q[:8]<LOWER).any() or (q[:8]>UPPER).any() or (q[8:]<[0.,0.,0.,.24,.20,.38]).any() or (q[8:]>[.20,.5,.08,.6,1.,.62]).any():
                raise ValueError("Exact stage-two predictive controller out of envelope")
            stage2_rows.append(q)
        print(f"[dribble CUDA] allocating {n} worlds, {steps} max substeps",flush=True)
        started=time.monotonic()
        with wp.ScopedDevice(self.device),wp.ScopedStream(self.stream):
            gd=mw.put_data(m,mj.MjData(m),nworld=n,nconmax=256,njmax=1024)
            qpos=wp.to_torch(gd.qpos);qvel=wp.to_torch(gd.qvel);ctrl=wp.to_torch(gd.ctrl)
            elapsed=wp.to_torch(gd.time);geom_xpos=wp.to_torch(gd.geom_xpos);actforce=wp.to_torch(gd.actuator_force)
            def tensor(x):return torch.as_tensor(x,dtype=torch.float32,device="cuda")
            def zeros():return torch.zeros(n,device="cuda")
            def flags():return torch.zeros(n,dtype=torch.bool,device="cuda")
            def missing():return torch.full((n,),float("nan"),device="cuda")
            qp=np.tile(c.initial_q,(n,1));qv=np.tile(c.initial_v,(n,1));qp[:,36:39]=initial_positions;qp[:,39:43]=[1,0,0,0]
            qv[:,35:38]=initial_velocities;qv[:,38:41]=0
            qpos.copy_(tensor(qp));qvel.copy_(tensor(qv));ctrl.copy_(tensor(np.tile(c.ready,(n,1))))
            params=tensor(parameters);delay,down,up,bdelay,feedback,trim,tx,ty=params.unbind(1)
            stage2_tensor=tensor(np.stack(stage2_rows));has_stage2=torch.tensor(stage2_enabled,dtype=torch.bool,device="cuda")
            extras=tensor(np.tile([0.,0.,0.,.24,.20,.50],(n,1)))
            lead,center,follow,correction_cap,strike_fraction,contact_height=extras.unbind(1)
            neutral=torch.tensor([neutral for _,_,neutral,_,_ in jobs],dtype=torch.bool,device="cuda")
            hi=tensor(HIGH);lo=tensor(LOW);lower=tensor(c.lo);upper=tensor(c.hi)
            arm_ids=torch.as_tensor(ARM,dtype=torch.long,device="cuda");arm_dofs=arm_ids+6
            ball,hand,floor=c.ball,c.hand,c.floor;pads=sorted(c.pads)
            force_lo=tensor(m.actuator_forcerange[:,0]);force_hi=tensor(m.actuator_forcerange[:,1])
            hand_body=wp.array(np.full(n,m.geom_bodyid[hand],np.int32),dtype=int,device=self.device)
            point=wp.empty(n,dtype=wp.vec3,device=self.device);point_view=wp.to_torch(point)
            jac=wp.zeros((n,3,m.nv),dtype=float,device=self.device);jac_view=wp.to_torch(jac)
            print("[dribble CUDA] forward/JIT",flush=True)
            mw.forward(self.gm,gd);wp.synchronize_stream(self.stream)
            step=lambda:mw.step(self.gm,gd)
            if self.step_mode=="graph":
                step=capture_physics_step(wp,device=self.device,stream=self.stream,step=step,
                    clock=lambda:elapsed.detach().cpu().numpy(),synchronize=lambda:wp.synchronize_stream(self.stream))
            geoms=wp.to_torch(gd.contact.geom);worlds=wp.to_torch(gd.contact.worldid)
            distances=wp.to_torch(gd.contact.dist);count=wp.to_torch(gd.nacon);overflow=wp.to_torch(gd.overflow)
            slots=torch.arange(len(geoms),device="cuda");contact_ids=wp.array(np.arange(len(geoms),dtype=np.int32),dtype=int,device=self.device)
            contact_forces=wp.zeros(len(geoms),dtype=wp.spatial_vector,device=self.device);force_view=wp.to_torch(contact_forces)
            ids=torch.tensor([hand,floor]+pads,dtype=torch.int64,device="cuda")
            opposing=torch.tensor([ball,ball]+[floor]*len(pads),dtype=torch.int64,device="cuda")
            # Every world keeps its first terminal state in diagnostics; no resets or teleports.
            done=flags();valid=~done;reason=torch.zeros(n,dtype=torch.int64,device="cuda")
            prev_hand=flags();grounded=flags();pending=missing();chain=missing();apex=qpos[:,38].clone()
            phase=torch.zeros(n,dtype=torch.int64,device="cuda");start=delay.clone();stamp=torch.full_like(delay,-1.)
            cycles=zeros();unique=zeros();free=zeros();dead=zeros();other_ticks=zeros();peak_palm=zeros();peak_floor=zeros();excess=zeros()
            max_tilt=zeros();min_height=torch.full_like(delay,2.);end_pads=zeros();end_elapsed=zeros()
            first_floor_xy=torch.full((n,2),float("nan"),device="cuda");first_floor_vxy=first_floor_xy.clone()
            max_postfloor_apex=zeros();ever_floor=flags();switched=flags();second_floor_seen=flags();second_floor_apex=zeros();second_floor_vz=missing()
            # Keep actual contact/cycle event flags and sampled contact positions.
            event_flags=torch.zeros((steps,n,3),dtype=torch.bool,device="cuda")
            event_pos=torch.zeros((steps,n,3),device="cuda");event_vel=torch.zeros_like(event_pos)
            event_floor_time=torch.full((steps,n),float("nan"),device="cuda")
            event_apex=torch.zeros((steps,n),device="cuda")
            palm_coords=tensor(c.base_hand[:2]);feed_center=palm_coords+tensor(FEED)
            for i in range(steps):
                t=i*.002
                s=((t-start)/down).clamp(0,1);s=s*s*(3-2*s)
                u=((t-stamp-follow)/up).clamp(0,1);u=u*u*(3-2*u)
                target0=hi+s[:,None]*(lo-hi);target0[:,5]+=trim*s
                target1=lo+u[:,None]*(hi-lo);target1[:,5]+=trim*(1-u)
                target=torch.where((phase==0)[:,None],target0,torch.where((phase==1)[:,None],target1,hi))
                if i%5==0:
                    point_view.copy_(geom_xpos[:,hand])
                    mw.jac(self.gm,gd,jac,None,point,hand_body)
                    J=jac_view.index_select(2,arm_dofs)[:,:2]
                    ball_xy=qpos[:,36:38]
                    lead_xy=lead[:,None]*qvel[:,35:37]+center[:,None]*(ball_xy-(feed_center))
                    error_cap=torch.where(switched,torch.full_like(lead,.20),torch.full_like(lead,.15))
                    err=(ball_xy+torch.stack((tx,ty),1)+lead_xy-geom_xpos[:,hand,:2]).maximum(-error_cap[:,None]).minimum(error_cap[:,None])
                    # Explicit batched 2x2 regularized solve, no host sync.
                    A=J@J.transpose(1,2);a=A[:,0,0]+.015;b=A[:,0,1];d=A[:,1,1]+.015;det=a*d-b*b
                    inv_e=torch.stack(((d*err[:,0]-b*err[:,1])/det,(a*err[:,1]-b*err[:,0])/det),1)
                    adjust=(J.transpose(1,2)@inv_e[:,:,None]).squeeze(2)
                    value=(target+(feedback[:,None]*adjust).maximum(-correction_cap[:,None]).minimum(correction_cap[:,None])).maximum(lower).minimum(upper)
                    ctrl[:,arm_ids]=torch.where(neutral[:,None],hi, value)
                step()
                good=torch.isfinite(qpos).all(1)&torch.isfinite(qvel).all(1)&torch.isfinite(actforce).all(1)
                good&=(elapsed-(i+1)*.002).abs()<.001
                good&=~overflow.reshape(-1).bool().any()
                good&=count.reshape(-1)[0]<=len(geoms)
                running=~done&good;valid&=good|done
                reason=torch.where(~done&~good,torch.full_like(reason,5),reason)
                world=worlds.long().clamp(0,n-1)
                packed=(slots<count.reshape(-1)[0])&(distances<=0)&(worlds>=0)&(worlds<n)
                a,b=geoms[:,0],geoms[:,1]
                pairs=packed[:,None]&(((a[:,None]==ids)&(b[:,None]==opposing))|((b[:,None]==ids)&(a[:,None]==opposing)))
                counts=torch.zeros((n,len(ids)),dtype=torch.int32,device="cuda")
                counts.scatter_add_(0,world[:,None].expand(-1,len(ids)),pairs.to(torch.int32))
                touching=counts>0;hand_touch=touching[:,0]&running;floor_touch=touching[:,1]&running
                ball_contact=packed&((a==ball)|(b==ball))
                is_other=ball_contact&~pairs[:,:2].any(1)
                other_count=torch.zeros(n,dtype=torch.int32,device="cuda")
                other_count.scatter_add_(0,world,is_other.to(torch.int32));other=(other_count>0)&running
                other_ticks+=other.float();pending=torch.where(other,missing(),pending);chain=torch.where(other,missing(),chain)
                mw.contact_force(self.gm,gd,contact_ids,False,contact_forces)
                for mask,peak in ((pairs[:,0],peak_palm),(pairs[:,1],peak_floor)):
                    world_force=zeros();world_force.scatter_reduce_(0,world,torch.where(mask,force_view[:,0],torch.zeros_like(force_view[:,0])),reduce="amax",include_self=True)
                    peak.copy_(torch.where(running,torch.maximum(peak,world_force),peak))
                pos=qpos[:,36:39];vel=qvel[:,35:38]
                apex=torch.where(running,torch.maximum(apex,pos[:,2]),apex)
                max_postfloor_apex=torch.where(running&ever_floor,torch.maximum(max_postfloor_apex,pos[:,2]),max_postfloor_apex)
                second_floor_apex=torch.where(running&second_floor_seen,torch.maximum(second_floor_apex,pos[:,2]),second_floor_apex)
                new_floor=floor_touch&~grounded
                second_new=new_floor&(cycles>=1)&~second_floor_seen
                second_floor_seen|=second_new;second_floor_vz=torch.where(second_new,vel[:,2],second_floor_vz)
                switch=new_floor&~torch.isnan(chain)&has_stage2&~switched
                # Exactly the native switch: only actual first floor contact
                # changes controller parameters; qpos/qvel never overwritten.
                params=torch.where(switch[:,None],stage2_tensor[:,:8],params)
                extras=torch.where(switch[:,None],stage2_tensor[:,8:],extras)
                delay,down,up,bdelay,feedback,trim,tx,ty=params.unbind(1)
                lead,center,follow,correction_cap,strike_fraction,contact_height=extras.unbind(1)
                switched|=switch
                first=new_floor&torch.isnan(first_floor_xy[:,0])
                first_floor_xy=torch.where(first[:,None],pos[:,:2],first_floor_xy)
                first_floor_vxy=torch.where(first[:,None],vel[:,:2],first_floor_vxy)
                ever_floor|=new_floor;grounded|=new_floor
                qualifies=new_floor&~torch.isnan(chain)&((elapsed-chain)>.02)&~hand_touch&(apex>=.30)&torch.isnan(pending)
                pending=torch.where(qualifies,elapsed,torch.where(new_floor,missing(),pending))
                chain=torch.where(new_floor&~qualifies,missing(),chain)
                free+=(new_floor&~qualifies).float()
                apex=torch.where(new_floor,pos[:,2],apex)
                phase=torch.where(new_floor,torch.zeros_like(phase),phase)
                start=torch.where(new_floor,t+bdelay,start)
                released=grounded&running&~floor_touch&(pos[:,2]>.14)
                pred=released&switched&(vel[:,2]>0)
                peak=pos[:,2]+vel[:,2]**2/(2*9.81)
                target_z=torch.minimum(contact_height,(peak-.005).clamp_min(.30))
                disc=vel[:,2]**2-2*9.81*(target_z-pos[:,2])
                hit=(vel[:,2]-torch.sqrt(disc.clamp_min(0)))/9.81
                start=torch.where(pred,t+(hit-strike_fraction*down+bdelay*.25).clamp_min(0),start)
                phase=torch.where(pred,torch.zeros_like(phase),phase)
                grounded&=~released
                new_hand=hand_touch&~prev_hand&~floor_touch
                initial=new_hand&torch.isnan(chain)&torch.isnan(pending)
                complete=new_hand&~torch.isnan(pending)&((elapsed-pending)>.02)&(apex>=.30)&~initial
                event_flags[i,:,0]=new_floor;event_flags[i,:,1]=new_hand;event_flags[i,:,2]=complete
                event_pos[i]=pos;event_vel[i]=vel;event_floor_time[i]=pending;event_apex[i]=apex
                cycles+=complete.float();unique+=(initial|complete).float()
                chain=torch.where(initial|complete,elapsed,chain);pending=torch.where(complete,missing(),pending)
                apex=torch.where(initial|complete,pos[:,2],apex);free=torch.where(initial|complete,zeros(),free)
                new_phase=new_hand&(~switched|(phase!=1))
                phase=torch.where(new_phase,torch.ones_like(phase),phase)
                stamp=torch.where(new_phase,torch.full_like(stamp,t),stamp)
                phase=torch.where(running&(phase==1)&((t-stamp)>=up+follow),torch.full_like(phase,2),phase)
                prev_hand=hand_touch
                tilt=torch.acos((1-2*(qpos[:,4]**2+qpos[:,5]**2)).clamp(-1,1))
                max_tilt=torch.where(running,torch.maximum(max_tilt,tilt),max_tilt)
                min_height=torch.where(running,torch.minimum(min_height,qpos[:,2]),min_height)
                actual_excess=torch.maximum(actforce-force_hi,force_lo-actforce).amax(1)
                excess=torch.where(running,torch.maximum(excess,actual_excess),excess)
                end_pads=torch.where(running,touching[:,2:].sum(1),end_pads);end_elapsed=torch.where(running,elapsed,end_elapsed)
                dead=torch.where(running&(pos[:,2]<.15)&(vel[:,2].abs()<.4),dead+1,zeros())
                # Same ordered terminal gates as native.
                fall=running&((qpos[:,2]<.65)|(tilt>.45))
                lost=running&~fall&((torch.linalg.vector_norm(pos[:,:2]-palm_coords,dim=1)>.55)|(pos[:,2]>1.4))
                uncontrolled=running&~fall&~lost&(free>=2);deadball=running&~fall&~lost&~uncontrolled&(dead>=150)
                for mask,code in ((fall,1),(lost,2),(uncontrolled,3),(deadball,4)):
                    reason=torch.where(mask,torch.full_like(reason,code),reason)
                done|=~good|fall|lost|uncontrolled|deadball
                if i%32==0 and bool(done.all().item()):break
                if i%256==0:print(f"[dribble CUDA] {i+1}/{steps} steps",flush=True)
            wp.synchronize_stream(self.stream)
            self.metadata["batches"].append({"worlds":n,"stepsDispatched":i+1,"seconds":time.monotonic()-started})
            # Copy once for preserved event bank, no per-step host synchronization.
            arrays=[x.detach().cpu().numpy() for x in (valid,reason,cycles,unique,other_ticks,peak_palm,peak_floor,excess,min_height,max_tilt,end_pads,end_elapsed,first_floor_xy,first_floor_vxy,max_postfloor_apex,second_floor_apex,second_floor_vz)]
            event=event_flags[:i+1].cpu().numpy();positions=event_pos[:i+1].cpu().numpy();velocities=event_vel[:i+1].cpu().numpy()
            floortime=event_floor_time[:i+1].cpu().numpy();apices=event_apex[:i+1].cpu().numpy()
            reasons=["duration","fall","lost","two-uncontrolled-bounces","dead-ball","nonfinite-or-overflow"]
            rows=[]
            for j,((p,seed,neut,stage2,stress),row) in enumerate(zip(jobs,zip(*arrays))):
                v,r,cy,un,ot,ph,pf,exc,mh,mt,pads,el,xy,vxy,apa,apa2,vz2=row
                events=[]
                for k in np.flatnonzero(event[:,j].any(1)):
                    for idx,name in enumerate(("floor","palm","complete-hand-floor-hand")):
                        if event[k,j,idx]:
                            info={"event":name,"t":float((k+1)*.002)}
                            if idx<2:info.update(position=positions[k,j].tolist(),velocity=velocities[k,j].tolist())
                            else:info.update(floorTime=float(floortime[k,j]),reboundApexM=float(apices[k,j]))
                            events.append(info)
                rows.append({"seed":seed,"stress":bool(stress),"parameters":np.asarray(p).tolist(),"stage2":None if stage2 is None else np.asarray(stage2).tolist(),"neutral":neut,
                    "initialBallPosition":initial_positions[j].tolist(),"initialBallVelocity":list(initial_velocities[j]),
                    "valid":bool(v),"ballRespawns":0,"termination":reasons[int(r)],"elapsedSeconds":float(el),
                    "cycles":int(cy),"uniqueHandEvents":int(un),"otherBallContactTicks":int(ot),
                    "peakPalmNormalForceN":float(ph),"peakFloorNormalForceN":float(pf),"maxActuatorLimitExcessNm":float(exc),
                    "minRootHeightM":float(mh),"maxRootTiltRad":float(mt),"finalFootPads":int(pads),
                    "firstFloorXY":xy.tolist() if np.isfinite(xy).all() else None,
                    "firstFloorVXY":vxy.tolist() if np.isfinite(vxy).all() else None,
                    "maxPostFloorApexM":float(apa),"maxAfterSecondFloorApexM":float(apa2),"secondFloorVz":float(vz2) if np.isfinite(vz2) else None,"events":events})
            return rows


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,required=True);p.add_argument("--native-report",type=Path,required=True)
    p.add_argument("--cases",type=int,default=8,choices=(4,8,12,16,20))
    p.add_argument("--step-mode",choices=("eager","graph"),default="eager")
    p.add_argument("--generations",type=int,default=0,choices=(0,1,2))
    args=p.parse_args();cpu=Court();gpu=WarpCourt(cpu,step_mode=args.step_mode)
    native=json.loads(args.native_report.read_text())
    if native["modelSha256"]!=hashlib.sha256(XML.read_bytes()).hexdigest():raise ValueError("Native model hash mismatch")
    best=np.asarray(native["candidateParameters"])
    result={"schemaVersion":1,"kind":"regulation-ball-g1-cuda-dribble-probe","modelSha256":native["modelSha256"],
            "metadata":gpu.metadata,"train":[],"holdout":{}}
    rng=np.random.default_rng(8120);mean=best.copy();std=(UPPER-LOWER)*.1;bestscore=-1e9
    args.out.parent.mkdir(parents=True,exist_ok=True)
    for epoch in range(args.generations+1):
        pop=[best] if epoch==0 else np.clip(rng.normal(mean,std,(4,8)),LOWER,UPPER)
        rows=gpu.batch((q,seed,False) for q in pop for seed in TRAIN_SEEDS)
        ranking=[]
        for i,q in enumerate(pop):
            trials=rows[i*len(TRAIN_SEEDS):(i+1)*len(TRAIN_SEEDS)]
            score=float(np.mean([cpu.score(r) for r in trials]))
            ranking.append((score,q));result["train"].append({"epoch":epoch,"parameters":q.tolist(),"reward":score,"episodes":trials})
            if score>bestscore:bestscore=score;best=q.copy()
        if epoch:
            ranking.sort(key=lambda a:a[0],reverse=True);elite=np.stack([x[1] for x in ranking[:2]])
            mean=.4*mean+.6*elite.mean(0);std=np.maximum(.5*std+.5*elite.std(0),.025*(UPPER-LOWER))
        args.out.write_text(json.dumps(result,separators=(",",":"),allow_nan=False)+"\n")
    for label,q,neutral in (("neutral",CALIBRATED,True),("calibrated",CALIBRATED,False),("candidate",best,False)):
        seeds=HOLDOUT_SEEDS[:args.cases]
        native_rows=[cpu.run(q,s,neutral=neutral) for s in seeds]
        cuda_rows=gpu.batch((q,s,neutral) for s in seeds)
        result["holdout"][label]={"native":{"summary":summary(native_rows),"episodes":native_rows},
            "cuda":{"summary":summary(cuda_rows),"episodes":cuda_rows},
            "cycleCountAgreement":sum(a["cycles"]==b["cycles"] for a,b in zip(native_rows,cuda_rows))}
        print(label,result["holdout"][label]["native"]["summary"],result["holdout"][label]["cuda"]["summary"],flush=True)
        args.out.write_text(json.dumps(result,separators=(",",":"),allow_nan=False)+"\n")
    result["candidateParameters"]=best.tolist();args.out.write_text(json.dumps(result,separators=(",",":"),allow_nan=False)+"\n")


if __name__=="__main__":main()
