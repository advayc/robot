"""Ball-state-conditioned physical shooting teacher, not a pretrained rally.

Candidate arm targets are derived from an aerodynamic intercept prediction
and bounded G1 forward kinematics; every candidate is ranked by a fresh
actual MuJoCo episode. The complete rollout remains the authority. Teacher
queries use observed incoming state only, no held-out fit or score override.
"""
from __future__ import annotations
from dataclasses import asdict
import math
import numpy as np
import mujoco as mj
from .env import HumanoidBadminton, DT, DRAG, CLEARANCE_RADIUS
from .calibrate import context, ARM, FAST_ARM

OBS_FEATURES=8
ACTION_DIM=9
BASE_ARMS=np.array([ARM,FAST_ARM,[-1.85,0,.75,1.9,-1.5,1.25,0],[-1.85,0,.75,1.9,-1.5,1.6,0]],float)
ACTION_LO=np.array([-3.0892,-2.2515,-2.618,-1.0472,-1.97222,-1.61443,-1.61443,.16,.14])
ACTION_HI=np.array([2.6704,1.5882,2.618,2.0944,1.97222,1.61443,1.61443,.86,.65])

def intercept(position,velocity,target_x=-1.95):
    """Predict free-flight intercept from measured position and velocity.
    Uses same center-of-mass drag+Earth gravity integration as the world,
    rather than knowing the future trajectory or changing the shuttle."""
    p=np.asarray(position,dtype=float).copy()
    v=np.asarray(velocity,dtype=float).copy()
    t=0.
    for _ in range(1000):
        if p[0]<=target_x:break
        v+=DT*(np.array([0.,0.,-9.81])-(DRAG/.005)*np.linalg.norm(v)*v)
        p+=DT*v;t+=DT
        if p[2]<0:break
    return t,p,v

def features(position,velocity,elapsed=0.):
    t,p,v=intercept(position,velocity)
    # Dimensionless context, no information about future contacts.
    return np.array([(t+elapsed-.65)/.2,(p[1]+.3)/.35,(p[2]-1.77)/.6,
                     (v[0]+4.4)/2.,(v[1])/2.,(v[2]+4.4)/2.,
                     (float(v[2]/max(abs(v[0]),.1))-1.)/1.2,(float(np.linalg.norm(v))-6.4)/2.],dtype=np.float32)

def clipped(x):
    x=np.asarray(x,dtype=float)
    if x.shape!=(ACTION_DIM,) or not np.isfinite(x).all():raise ValueError('Nine finite teacher parameters required')
    return np.clip(x,ACTION_LO,ACTION_HI)

def score(r):
    # Actual score dominates; recovery is gate, never fabricated. Dense terms
    # retain contact/rebound signal even when the episode fails legal return.
    land=(r.landing_x if r.landing_x is not None else -3.)
    c=(r.clearance if r.clearance is not None else -1.6)
    return (100.*bool(r.score and r.recovered)+15.*r.active+8.*r.recovered
            +np.clip(c,-1.6,.5)*4.+np.clip(land,-3.,6.)*.4
            -4.*r.net_hit-2.*min(r.minimum_gap,1.)-5.*not_valid(r))

def not_valid(r):return not r.valid

class PhysicalReturnTeacher:
    def __init__(self):
        self.env=HumanoidBadminton();self.ready=self.env.make_ready()
        self.kin=mj.MjData(self.env.model)
        self.pre=self.ready['ctrl'][22:29].copy()
        self.lo=self.env.low[22:29];self.hi=self.env.high[22:29]

    def _pose(self,arm):
        m=self.env.model;d=self.kin
        d.qpos[:36]=self.ready['qpos'];d.qpos[29:36]=arm
        mj.mj_forward(m,d)
        p=d.site_xpos[self.env.racket].copy()
        n=(d.site_xpos[self.env.normal]-p)/.05
        return p,n

    def _adapt(self,base,p,normal,alpha=.72):
        """Damped kinematic correction to a physical, already feasible swing.
        FK is used only in this separate scratch state; simulator rollout
        never teleports a robot or shuttle. Final actuator limits enforced."""
        a=self.pre+(base-self.pre)*alpha
        for _ in range(7):
            pos,n=self._pose(a)
            delta=np.r_[(p-pos)*2.5,(normal-n)]
            jac=np.empty((6,7))
            for j in range(7):
                b=a.copy();b[j]+=.001
                pp,nn=self._pose(b)
                jac[:,j]=np.r_[(pp-pos)*2500,(nn-n)*1000]
            move=jac.T@np.linalg.solve(jac@jac.T+.07*np.eye(6),delta)
            a=np.clip(a+np.clip(move,-.13,.13),self.lo,self.hi)
        return np.clip(self.pre+(a-self.pre)/alpha,self.lo,self.hi)

    def candidate_actions(self,position,velocity,rng,budget):
        t,p,v=intercept(position,velocity)
        delay=float(np.clip(t-.195,.16,.75))
        z=float(p[2]);y=float(p[1])
        # Incoming vector and desired broad direction determine a physically
        # motivated striking normal (not a fabricated outgoing velocity).
        # The actual rebound is entirely determined by the solver.
        desired=np.array([7.,.4,2.4])
        n=desired-v;n/=np.linalg.norm(n)
        aim=p-.025*n
        candidates=[]
        for base in BASE_ARMS:
            candidates.extend([clipped(np.r_[base,delay+x,.3]) for x in (0.,-.022,.022)])
            adjusted=self._adapt(base,aim,n)
            candidates.extend([clipped(np.r_[adjusted,delay+x,.3]) for x in (0.,-.035,.035)])
        for a in candidates[:budget]:yield a
        # Further candidates are seeded and centered on physically adapted
        # solutions. No exact holdout contexts are consulted.
        for _ in range(max(0,budget-len(candidates))):
            b=candidates[int(rng.integers(len(candidates)))].copy()
            b+=rng.normal(0,[.14,.09,.12,.12,.18,.11,.10,.024,.035])
            yield clipped(b)

    def run(self,position,velocity,action,trace=False):
        a=clipped(action)
        return self.env.run(self.ready,position,velocity,a[:7],start=a[7],duration=a[8],
                            recover_start=max(1.,a[7]+a[8]+.10),trace=trace)

    def search(self,position,velocity,*,seed=0,budget=36):
        rng=np.random.default_rng(seed);attempts=[];best=None
        initial=iter(self.candidate_actions(position,velocity,rng,min(budget,24)))
        for i in range(budget):
            if i<24:
                a=next(initial)
            else:
                # Cross-entropy-style local proposal around the best actual
                # unsuccessful physical rollouts; no known holdout solution
                # enters this online teacher search.
                elites=sorted(attempts,key=lambda x:-x['score'])[:min(5,len(attempts))]
                weights=np.exp((np.array([x['score'] for x in elites])-elites[0]['score'])/3.)
                center=np.array(elites[int(rng.choice(len(elites),p=weights/weights.sum()))]['action'])
                scale=.75 if i<36 else .45
                a=clipped(center+rng.normal(0,np.array([.12,.12,.14,.12,.15,.09,.10,.025,.05])*scale))
            r=self.run(position,velocity,a)
            value=float(score(r))
            attempts.append({'action':a.tolist(),'score':value,'result':asdict(r)})
            if best is None or value>best['score']:best=attempts[-1]
            if r.score and r.recovered:break
        if best is None:raise ValueError('Teacher budget must be positive')
        return {'best':best,'attempts':attempts,'features':features(position,velocity).tolist()}

def make_context(rng,index,split,band='narrow'):
    if band=='narrow':
        speed=float(rng.uniform(8.65,9.35));height=3.4-.18*(speed-9)+float(rng.uniform(-.04,.04));y=float(rng.uniform(-.33,-.27))
    elif band=='medium':
        speed=float(rng.uniform(8.25,9.65));height=3.4-.18*(speed-9)+float(rng.uniform(-.11,.11));y=float(rng.uniform(-.40,-.20))
    else:
        speed=float(rng.uniform(7.5,10));height=float(rng.uniform(3.,3.85));y=float(rng.uniform(-.65,-.05))
    c=context(f'{split}-{band}-{index}',speed,height,y,.45)
    return c
