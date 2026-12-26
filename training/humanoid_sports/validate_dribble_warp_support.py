"""Verify actual Warp CPU support primitives on the native physical G1 model.

This ONLY tests cross-engine Jacobian and contact-force extraction from an
identical native state. It does not run CUDA or claim GPU closed-loop parity.
"""
import argparse,json
from pathlib import Path
import mujoco as mj
import numpy as np
import warp as wp
import mujoco_warp as mw
from .g1_dribble_curriculum import Court,ARM

def evaluate():
    c=Court();m,d=c.m,c.d
    j=np.zeros((3,m.nv));jr=np.zeros_like(j);mj.mj_jacGeom(m,d,j,jr,c.hand)
    with wp.ScopedDevice("cpu"):
        gm=mw.put_model(m);gd=mw.put_data(m,d,nworld=2,nconmax=256,njmax=1024)
        point=wp.array(np.tile(d.geom_xpos[c.hand],(2,1)).astype(np.float32),dtype=wp.vec3)
        body=wp.array(np.full(2,m.geom_bodyid[c.hand],np.int32),dtype=int)
        jac=wp.zeros((2,3,m.nv),dtype=float)
        mw.jac(gm,gd,jac,None,point,body);wp.synchronize()
        actual=jac.numpy()
        diff=float(np.max(np.abs(actual-j)));arm_diff=float(np.max(np.abs(actual[:,:,6+ARM]-j[:,6+ARM])))
        # Explicit separate drop scenario, no ball state writes during physics.
        d.qpos[36:43]=[3.,0.,.52,1.,0.,0.,0.];d.qvel[35:41]=0.;mj.mj_forward(m,d)
        for _ in range(500):
            mj.mj_step(m,d)
            if any(ct.dist<=0 and {ct.geom1,ct.geom2}=={c.ball,c.floor} for ct in d.contact[:d.ncon]):break
        idx=next(i for i,ct in enumerate(d.contact[:d.ncon]) if ct.dist<=0 and {ct.geom1,ct.geom2}=={c.ball,c.floor})
        f=np.zeros(6);mj.mj_contactForce(m,d,idx,f)
        gd2=mw.put_data(m,d,nworld=1,nconmax=256,njmax=1024)
        ids=wp.array([idx],dtype=int);forces=wp.zeros((1,),dtype=wp.spatial_vector)
        mw.contact_force(gm,gd2,ids,False,forces);wp.synchronize();force=forces.numpy()[0].astype(float)
    return {"backend":"Warp CPU API support proof, not CUDA","mujoco":mj.__version__,"warp":wp.__version__,
        "jacobianMaxAbsDelta":diff,"armJacobianMaxAbsDelta":arm_diff,
        "nativeFloorContactForce":f.tolist(),"warpFloorContactForce":force.tolist(),
        "forceMaxAbsDelta":float(np.max(np.abs(force-f))),"passed":bool(diff<1e-5 and np.max(np.abs(force-f))<.01)}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--out",type=Path,required=True);args=p.parse_args()
    result=evaluate();args.out.parent.mkdir(parents=True,exist_ok=True);args.out.write_text(json.dumps(result,indent=2)+"\n")
    print(json.dumps(result,indent=2));assert result["passed"]
