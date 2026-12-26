"""Run the exact paired G1 guard → fixed soft-ball release → recovery drill."""
import hashlib
import json
from pathlib import Path
import numpy as np
import mujoco as mj
from .court import ROOT, SOURCE, HULLS, SPEC, build, STARTS, BALL_POSITION

OUT=ROOT/"public/humanoid-defense"
DT=.002
HOME=np.array(SPEC["home"]*2)
GUARD_ONE=np.array(SPEC["squat"])
GUARD_ONE[[15,22]]=-1.2
GUARD_ONE[[18,25]]=1.0
GUARD=np.tile(GUARD_ONE,2)
RAMP=750

def blend(t):return t*t*t*(10+t*(-15+6*t))

def run():
    xml=build()
    m=mj.MjModel.from_xml_string(xml)
    d=mj.MjData(m)
    assert (m.nq,m.nv,m.nu,m.nkey,m.neq)==(79,76,58,1,1) and m.opt.timestep==DT
    pad_groups=[{m.geom(prefix+n).id for n in SPEC["footGroups"][side]} for prefix in ("a_","b_") for side in ("left","right")]
    pnames={m.geom(prefix+side+"_rubber_hand_contact").id:prefix+side+"_rubber_hand_contact" for prefix in ("a_","b_") for side in ("left","right")}
    ball=m.geom("practice_ball").id;floor=m.geom("floor").id
    for i in range(58):
        n=i%29
        assert np.allclose(m.actuator_ctrlrange[i],[SPEC["controlMin"][n],SPEC["controlMax"][n]])
        assert np.allclose(m.actuator_forcerange[i],[SPEC["forceMin"][n],SPEC["forceMax"][n]])
    mj.mj_resetDataKeyframe(m,d,0)
    def metrics():
        pads={int(g) for c in d.contact if floor in c.geom and c.dist<=0 for g in c.geom}
        tilt=[float(2*np.arcsin(min(1,np.hypot(d.qpos[q+4],d.qpos[q+5])))) for q in (0,36)]
        heights=[float(d.qpos[q+2]) for q in (0,36)]
        counts=[sum(id in pads for group in pad_groups[i:i+2] for id in group) for i in (0,2)]
        feet=[sum(any(id in pads for id in group) for group in pad_groups[i:i+2]) for i in (0,2)]
        return dict(heights=heights,tilts=tilt,padContacts=counts,footContacts=feet)
    def phase(name,targets,steps,release=False):
        from_q = GUARD.copy() if name == "recover" else np.r_[d.qpos[7:36],d.qpos[43:72]]
        peak=[0.,0.];min_height=[2.,2.];min_feet=[2,2];contact=set();first_hand=None
        if release:d.eq_active[m.equality("hold_practice_ball").id]=False
        for i in range(steps):
            r=1 if targets is HOME and name=="settle" or release else blend(min(1,(i+1)/RAMP))
            d.ctrl[:]=targets if release or name=="settle" else from_q+(targets-from_q)*r
            mj.mj_step(m,d)
            assert np.isfinite(d.qpos).all() and np.isfinite(d.qvel).all() and not d.warning.number.any()
            assert np.all(d.actuator_force>=np.array(SPEC["forceMin"]*2)-.001) and np.all(d.actuator_force<=np.array(SPEC["forceMax"]*2)+.001)
            values=metrics()
            for j in range(2):
                peak[j]=max(peak[j],values["tilts"][j]);min_height[j]=min(min_height[j],values["heights"][j]);min_feet[j]=min(min_feet[j],values["footContacts"][j])
            if release:
                for c in d.contact:
                    if ball in c.geom and c.dist<=0:
                        other=int(c.geom[0] if c.geom[1]==ball else c.geom[1]);contact.add(m.geom(other).name)
                        if other in pnames and first_hand is None:first_hand={"geom":pnames[other],"step":i+1,"releaseSeconds":(i+1)*DT}
        result=dict(name=name,steps=steps,seconds=steps*DT,end=metrics(),peakTilt=peak,minHeight=min_height,minFeet=min_feet)
        if release:result.update(contactGeometries=sorted(contact),firstHandContact=first_hand,ballEnd=d.qpos[72:75].tolist())
        assert all(z>.65 for z in min_height) and all(t<.16 for t in peak) and all(v==2 for v in min_feet) and all(v==2 for v in result["end"]["footContacts"])
        assert all(v>=6 for v in result["end"]["padContacts"])
        return result
    results=[phase("settle",HOME,1500),phase("guard",GUARD,1500),phase("release",GUARD,1000,True),phase("recover",HOME,1500)]
    assert results[2]["firstHandContact"] and results[2]["firstHandContact"]["geom"]=="a_left_rubber_hand_contact"
    assert "floor" in results[2]["contactGeometries"]
    assert all(abs(z-.792)<.015 for z in results[3]["end"]["heights"])
    report=dict(schemaVersion=1,kind="humanoid-defense-drill",nativeEngine=f"MuJoCo {mj.__version__}",
                sourceRevision=SPEC["sourceRevision"],modelSha256=hashlib.sha256(xml.encode()).hexdigest(),
                sourceSha256=hashlib.sha256(SOURCE.read_bytes()).hexdigest(),hullSha256=hashlib.sha256(HULLS.read_bytes()).hexdigest(),
                timestep=DT,modelDimensions={"nq":m.nq,"nv":m.nv,"nu":m.nu},guard=GUARD_ONE.tolist(),
                starts=STARTS,fixedBallPosition=BALL_POSITION,phases=results)
    OUT.mkdir(exist_ok=True)
    (OUT/"court.xml").write_text(xml)
    (OUT/"report.json").write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print(json.dumps(report,indent=2),flush=True)

if __name__=="__main__":run()
