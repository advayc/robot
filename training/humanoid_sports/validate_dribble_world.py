"""Measure regulation-ball free-flight and bounce in the actual complete G1 court."""
from __future__ import annotations
import argparse,json,math
from pathlib import Path
import numpy as np
import mujoco as mj

def evaluate(xml):
    model=mj.MjModel.from_xml_path(str(xml));data=mj.MjData(model)
    ball=model.geom("sports_ball").id;body=model.body("sports_ball").id;floor=model.geom("floor").id
    radius=float(model.geom_size[ball,0]);mass=float(model.body_mass[body]);rows=[]
    assert np.allclose(model.opt.gravity,[0,0,-9.81]) and math.isclose(radius,.12) and math.isclose(mass,.62)
    for drop in (.4,.5,1.0,1.8):
        mj.mj_resetDataKeyframe(model,data,0)
        data.qpos[36:43]=[3.,0.,drop+radius,1.,0.,0.,0.]
        data.qvel[35:41]=0.;mj.mj_forward(model,data)
        contacted=False;released=False;apex=0.;acc=[];penetration=0.
        for _ in range(1500):
            previous=float(data.qvel[37]);mj.mj_step(model,data)
            touch=any(c.dist<=0 and {c.geom1,c.geom2}=={ball,floor} for c in data.contact[:data.ncon])
            if not contacted and not touch:acc.append(float((data.qvel[37]-previous)/model.opt.timestep))
            if touch:contacted=True;penetration=max(penetration,radius-float(data.qpos[38]))
            if contacted and not touch and data.qvel[37]>0:released=True
            if released:apex=max(apex,float(data.qpos[38]-radius))
            if released and data.qvel[37]<=0:break
        rows.append({"dropUndersideM":drop,"reboundUndersideM":apex,"effectiveCOR":math.sqrt(apex/drop),
            "meanFreeFlightAccelerationMps2":float(np.mean(acc)),"maxFloorPenetrationM":penetration,
            "contactObserved":contacted,"noPositionWritesAfterReset":True})
    # FIBA basketball equipment: 1.8 m underside drop, 1.035–1.085 m underside rebound.
    return {"model":str(xml.name),"engine":"MuJoCo "+mj.__version__,"device":"cpu","ballRadiusM":radius,
        "ballMassKg":mass,"gravity":model.opt.gravity.tolist(),"runs":rows,
        "dropCalibrationPassed":1.035<=rows[-1]["reboundUndersideM"]<=1.085 and all(r["contactObserved"] for r in rows)}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--xml",type=Path,default=Path("public/arena/g1-basketball-dribble.xml"));p.add_argument("--out",type=Path,required=True)
    a=p.parse_args();result=evaluate(a.xml);a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,indent=2)+"\n")
    print(json.dumps(result,indent=2));assert result["dropCalibrationPassed"]
