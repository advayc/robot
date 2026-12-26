"""Reproducible native replay of the exact public possession plan (MuJoCo/numpy).
No learned or animated state. Each trial explicitly resets the scenario once;
after that, only original actuator control setpoints are writable.
"""
from pathlib import Path
from hashlib import sha256
import json
import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
XML = ROOT / "public/arena/g1-basketball-dribble.xml"
PLAN = json.loads((ROOT / "public/arena/g1-basketball-carry.json").read_text())
assert sha256(XML.read_bytes()).hexdigest() == PLAN["modelSha256"]
m = mj.MjModel.from_xml_path(str(XML))
d = mj.MjData(m)
assert (m.nq, m.nv, m.nu, m.neq) == (43, 41, 29, 0)
assert np.allclose(m.opt.gravity, [0, 0, -9.81]) and m.opt.timestep == .002
ball = m.geom("sports_ball").id
assert m.geom_size[ball,0] == .12 and m.body_mass[m.geom_bodyid[ball]] == .62
floor = m.geom("floor").id
hands = [m.geom(f"{s}_rubber_hand_contact").id for s in ("left","right")]
feet = [m.body(f"{s}_ankle_roll_link").id for s in ("left","right")]
wrists = [m.body(f"{s}_wrist_yaw_link").id for s in ("left","right")]
pads = [[m.geom(f"{s}_contact_{i}").id for i in range(4)] for s in ("left","right")]
assert [m.actuator(i).name for i in range(29)] == PLAN["actuatorNames"]

def relative():
    return d.qpos[36:39] - d.xpos[wrists].mean(0)
def contacts():
    hc = set()
    fc = set()
    ground = False
    for c in d.contact[:d.ncon]:
        b = c.geom1 if c.geom2 == ball else c.geom2 if c.geom1 == ball else -1
        f = c.geom1 if c.geom2 == floor else c.geom2 if c.geom1 == floor else -1
        if b in hands: hc.add(b)
        if b == floor: ground = True
        if f in pads[0]+pads[1]: fc.add(f)
    return len(hc), ground, [sum(p in fc for p in group) for group in pads]

def trial(perturb):
    mj.mj_resetData(m,d)
    d.qpos[:] = PLAN["initialQpos"]
    d.qvel[:] = PLAN["initialQvel"]
    d.ctrl[:] = PLAN["initialCtrl"]
    for i,v in perturb.get("qpos",{}).items(): d.qpos[int(i)] += v
    for i,v in perturb.get("qvel",{}).items(): d.qvel[int(i)] += v
    mj.mj_forward(m,d)
    first_ball = d.qpos[36:39].copy()
    first_root = d.qpos[:3].copy()
    first_feet = d.xpos[feet].copy()
    first_rel = relative().copy()
    old = d.ctrl.copy()
    ticks = both = any_hand = floor_ticks = streak = longest = stance_loss = 0
    clearance = slip = tilt = relative_drift = ratio = 0.
    minz = 1.
    for stage in PLAN["stages"]:
        end = np.array(stage["target"])
        assert np.all(end>=m.actuator_ctrlrange[:,0]-1e-9) and np.all(end<=m.actuator_ctrlrange[:,1]+1e-9)
        for i in range(1,stage["ticks"]+1):
            t=i/stage["ticks"]
            b=t*t*t*(10+t*(-15+6*t))
            d.ctrl[:]=old+(end-old)*b
            mj.mj_step(m,d)
            ticks+=1
            hc,ground,fc=contacts()
            both+=hc==2; any_hand+=hc>0;floor_ticks+=ground
            relative_drift=max(relative_drift,float(np.linalg.norm(relative()-first_rel)))
            tilt=max(tilt,float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5])))))
            minz=min(minz,float(d.qpos[2]))
            ratio=max(ratio,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
            if stage["stage"].startswith("swing"):
                h=float(min(d.geom_xpos[g,2]-m.geom_size[g,0] for g in pads[1]))
                clearance=max(clearance,h)
                stance_loss+=fc[0]==0
                slip=max(slip,float(np.linalg.norm(d.xpos[feet[0],:2]-first_feet[0,:2])))
                streak=streak+1 if (fc[1]==0 and h>.004 and fc[0]>0) else 0
                longest=max(longest,streak)
        old=end
    hc,ground,fc=contacts()
    result={"perturbation":perturb,"ticks":ticks,"bothHandFraction":both/ticks,"anyHandFraction":any_hand/ticks,"ballFloorTicks":floor_ticks,
            "ballDeltaM":(d.qpos[36:39]-first_ball).tolist(),"rootDeltaM":(d.qpos[:3]-first_root).tolist(),"rightFootDeltaM":(d.xpos[feet[1]]-first_feet[1]).tolist(),
            "maxSwingLiftM":clearance,"supportedSwingS":longest*m.opt.timestep,"stanceLossTicks":stance_loss,"stanceSlipDuringSwingM":slip,
            "maxBallRelativeHandDriftM":relative_drift,"peakTilt":tilt,"minPelvis":minz,"peakTorqueRatio":ratio,"endPads":fc,"endHands":hc,"finalRootSpeed":float(np.linalg.norm(d.qvel[:3]))}
    result["passed"]=bool(ticks==6300 and both/ticks>=.99 and any_hand==ticks and floor_ticks==0 and result["ballDeltaM"][0]>.012 and result["rootDeltaM"][0]>.012 and result["rightFootDeltaM"][0]>.04 and longest*m.opt.timestep>.18 and clearance>.012 and stance_loss==0 and slip<.02 and tilt<.18 and minz>.68 and ratio<=1.000001 and relative_drift<.025 and fc==[4,4] and hc==2 and result["finalRootSpeed"]<.01)
    return result

if __name__=="__main__":
    knee=m.jnt_qposadr[m.joint("left_knee_joint").id]
    cases=[{},{"qpos":{36:.0005}},{"qpos":{38:.0005}},{"qpos":{37:.0005}},{"qvel":{0:.001}},{"qpos":{int(knee):.0005}}]
    results=[trial(p) for p in cases]
    expected=PLAN["expected"]
    assert abs(results[0]["ballDeltaM"][0]-expected["nativeBallAdvanceM"])<1e-8
    assert abs(results[0]["rootDeltaM"][0]-expected["nativePelvisAdvanceM"])<1e-8
    assert abs(results[0]["rightFootDeltaM"][0]-expected["nativeSwingFootAdvanceM"])<1e-8
    print(json.dumps({"passCount":sum(r["passed"] for r in results),"trials":results},indent=2))
