"""Experimental true 50Hz racket pose feedback for a physical standing return.

The source MuJoCo data is read at each policy tick. A damped Jacobian controller
targets the measured flight intercept and physical racket face orientation;
all 29 actual servo targets remain bounded. No direct robot/shuttle state
writes, no scoring override. This is analytic control, not learned PPO.
"""
from __future__ import annotations
import numpy as np
import mujoco as mj
from .teacher import intercept
from .env import cubic

class ReactiveRacket:
    def __init__(self,pre,position,velocity,*,swing_speed=1.7,lead=.045,face_lift=2.5,approach=.35,damping=.04):
        self.pre=np.asarray(pre).copy();self.last=self.pre.copy();self.recover_from=None;self.recover_at=None
        self.t0,p,v=intercept(position,velocity)
        self.swing_speed=swing_speed;self.lead=lead;self.face_lift=face_lift;self.approach=approach;self.damping=damping
        self.latest=self.t0
    def __call__(self,env,t):
        d=env.data;m=env.model
        shuttle=d.qpos[36:39].copy();velocity=d.qvel[35:38].copy()
        if shuttle[0]>-2.0 and velocity[0]<-.2 and t<self.t0+.10 and self.recover_at is None:
            rem,goal,incoming=intercept(shuttle,velocity)
            self.latest=t+rem
            if t<self.latest-self.approach:return self.pre.copy()
            # Desired normal from actual inbound velocity and a forward-up
            # target direction; physics determines the rebound.
            n=np.array([7.,.45,self.face_lift])-incoming;n/=np.linalg.norm(n)
            # Follow-through traverses the currently predicted impact point.
            # Lead compensates for finite physical servo response. This
            # target is an allowable motor command, not a body teleport.
            q=self.pre.copy()
            target=goal-.020*n
            target[0]+=np.clip(self.swing_speed*(-rem+self.lead),-.16,.16)
            phase=cubic((t-(self.latest-self.approach))/.23)
            for off in (0,6):
                q[off]+=.025*phase;q[off+3]-=.05*phase;q[off+4]+=.025*phase
            p=d.site_xpos[env.racket].copy();normal=(d.site_xpos[env.normal]-p)/.05
            if n@normal<0:n=-n
            Jp=np.zeros((3,m.nv));Jtip=np.zeros((3,m.nv))
            mj.mj_jacSite(m,d,Jp,None,env.racket);mj.mj_jacSite(m,d,Jtip,None,env.normal)
            A=np.vstack((Jp[:,28:35]*2.5,(Jtip-Jp)[:,28:35]/.05))
            err=np.r_[(target-p)*2.5,n-normal]
            delta=A.T@np.linalg.solve(A@A.T+self.damping*np.eye(6),err)
            arm=d.qpos[29:36]+np.clip(delta,-.24,.24)
            # Bias toward actual current joints; avoid snap at unreachable
            # impact configuration. Commands obey original joint limits.
            q[22:29]=np.clip(arm,env.low[22:29],env.high[22:29])
            self.last=q.copy()
            return q
        if self.recover_at is None:self.recover_at=t;self.recover_from=self.last.copy()
        alpha=cubic((t-self.recover_at)/.85)
        return (1-alpha)*self.recover_from+alpha*self.pre

def run(env,snap,case,**settings):
    ctl=ReactiveRacket(snap['ctrl'],case['position'],case['velocity'],**settings)
    return env.run(snap,case['position'],case['velocity'],snap['ctrl'][22:29],
                   start=.10,duration=.85,recover_start=1.,joint_controller=ctl)
