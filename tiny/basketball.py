"""Free-standing right-hand jump shot with a left guide hand.

The sole change to the project's dribbling XML is the rim distance. Both the
robot and ball have free bases. No external wrench, weld or grasp constraint
is used. A static two-hand keyframe settles for two seconds under gravity.
The controller sees its own joint state, the goal and the starting ball pose.
It squeezes for 36 ms before an independent grip disturbance. Both active
and idle trials then start from the same perturbed position and velocity.
"""

from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np

from .policies.basketball import N as PRELOAD
from .policies.basketball import f

ARENA = Path(__file__).resolve().parents[1] / "public/arena"
MODEL = ARENA / "g1-basketball-dribble.xml"
# Static keyframe. The preloaded servo targets maintain contact in gravity.
BALL = np.array([0.18153820235668372, -0.05197942680534967, 1.3359071311027015])
ARMS = np.array(
    [
        -1.3024245324153259,
        0.04836297229947377,
        -0.184376223839832,
        -0.4402022623389042,
        -0.37597312477582107,
        0.2501426979392147,
        0.8352935131906841,
        -1.0187688195884508,
        -0.27141467197166574,
        -0.08926269616049669,
        -0.6918638413340265,
        -0.6052732553981492,
        -0.03254052008271891,
        -0.7924692956261634,
    ]
)
HOME = np.array(
    [
        -0.225,
        0.068,
        0.0,
        0.43,
        -0.187,
        -0.068,
        -0.225,
        -0.068,
        0.0,
        0.43,
        -0.187,
        0.068,
        0.105,
        -0.003275255862265299,
        0.0010872223049496824,
        -1.3150227116986752,
        0.0474965764170378,
        -0.18818164698571477,
        -0.4421339388720385,
        -0.37685654196379165,
        0.24984739208176568,
        0.8327805286625477,
        -1.026125580059693,
        -0.27374604661135477,
        -0.08561362704998199,
        -0.6884044119993307,
        -0.6051006236744041,
        -0.03245869766329549,
        -0.7896691924645665,
    ]
)
DT = 0.002
STEPS = 1650
RADIUS = 0.12
HEIGHT = 3.05
LIMIT = 0.225 - 0.012 - RADIUS
SIDES = ("left", "right")


def make(case=None):
    x = 1.75 if case is None else case["distance"]
    xml = MODEL.read_text().replace("12.425 0 3.05", f"{x} 0 3.05")
    m = mj.MjModel.from_xml_string(xml)
    assert m.neq == 0 and m.opt.timestep == DT and m.nu == 29
    assert m.jnt_type[0] == m.jnt_type[-1] == mj.mjtJoint.mjJNT_FREE
    assert m.geom("sports_ball").size[0] == RADIUS
    np.testing.assert_array_equal(m.body("sports_hoop").pos, [x, 0, HEIGHT])
    return m


def pads(m):
    return [m.geom(f"{side}_contact_{i}").id for side in SIDES for i in range(4)]


@lru_cache(maxsize=3)
def ready(m):
    d = mj.MjData(m)
    mj.mj_resetDataKeyframe(m, d, 0)
    d.qpos[:7] = [0, 0, 0.779, 1, 0, 0, 0]
    d.qpos[7:19] = HOME[:12]
    d.qpos[19:22] = [0.105, 0, 0.02]
    d.qpos[22:36] = ARMS
    d.qpos[36:39] = BALL
    d.qpos[39:43] = [1, 0, 0, 0]
    d.ctrl[:] = HOME
    mj.mj_forward(m, d)
    d.qpos[2] += 0.005 - d.geom_xpos[pads(m), 2].min()
    mj.mj_forward(m, d)
    mj.mj_step(m, d, nstep=1000)
    assert np.linalg.norm(d.qvel[35:38]) < 0.025 and d.qpos[38] > 1.3
    return d.qpos.copy(), d.qvel.copy()


def preload(m, policy=f):
    """Measure both palm forces while closing the grip before a reset nudge."""
    d = mj.MjData(m)
    d.qpos[:], d.qvel[:] = ready(m)
    center = d.qpos[36:39].copy()
    x = m.body("sports_hoop").pos[0]
    hands = [m.geom(s + "_rubber_hand_contact").id for s in SIDES]
    force = np.empty(6)
    minimum = np.full(2, np.inf)
    ball = m.geom("sports_ball").id
    floor = m.geom("floor").id
    foot = pads(m)
    for i in range(-PRELOAD, 0):
        d.ctrl[:] = HOME
        policy(i * DT, d.ctrl, x, *center, d.qpos, d.qvel)
        assert np.all(d.ctrl >= m.actuator_ctrlrange[:, 0]) and np.all(
            d.ctrl <= m.actuator_ctrlrange[:, 1]
        )
        if i == -PRELOAD:
            mj.mj_forward(m, d)
        mj.mj_step(m, d)
        load = np.zeros(2)
        for j, (ga, gb) in enumerate(d.contact.geom):
            if ball in (ga, gb):
                hand = int(ga + gb - ball)
                assert hand in hands
                mj.mj_contactForce(m, d, j, force)
                load[hands.index(hand)] += force[0]
            else:
                assert floor in (ga, gb) and ga + gb - floor in foot
        minimum = np.minimum(load, minimum)
    assert min(minimum) > 1e-5
    return d.qpos.copy(), d.qvel.copy(), minimum


def cases(n, seed):
    rng = np.random.default_rng(seed)
    for x, y, z, distance in rng.uniform([-0.002] * 3 + [1.45], [0.002] * 3 + [2.1], (n, 4)):
        yield dict(distance=float(distance), offset=[float(x), float(y), float(z)])


def _crown(m, d):
    # Highest point of the actual helmet collision mesh at this step.
    torso = m.body("torso_link")
    candidates = np.flatnonzero(m.geom_bodyid == torso.id)
    g = max(candidates, key=lambda k: m.geom_pos[k, 2])
    mesh = m.geom_dataid[g]
    a = m.mesh_vertadr[mesh]
    z = m.mesh_vert[a : a + m.mesh_vertnum[mesh]] @ d.geom_xmat[g].reshape(3, 3)[2]
    return float(z.max() + d.geom_xpos[g, 2])


def _release(m, q, v):
    d = mj.MjData(m)
    d.qpos[:] = q
    mj.mj_fwdPosition(m, d)
    palm = d.body("right_wrist_yaw_link")
    elbow = d.body("right_elbow_link")
    frame = palm.xmat.reshape(3, 3)
    spin = d.body("sports_ball").xmat.reshape(3, 3) @ v[38:41]
    # World Y is lateral. A negative velocity here is backspin for a +X shot.
    return dict(
        release_height=float(q[38]),
        crown=_crown(m, d),
        hand_behind=float(q[36] - palm.xpos[0] - 0.10 * frame[0, 0]),
        finger_up=float(frame[2, 0]),
        wrist_height=float(palm.xpos[2]),
        elbow_height=float(elbow.xpos[2]),
        velocity=v[35:38].tolist(),
        spin=spin.tolist(),
    )


def _flight(q, x):
    z = q[:, 38]
    down = np.flatnonzero((z[:-1] >= HEIGHT) & (z[1:] < HEIGHT))
    if not len(down):
        return None, None, False
    j = down[0]
    fraction = (HEIGHT - z[j]) / (z[j + 1] - z[j])
    center = q[j, 36:38] + fraction * (q[j + 1, 36:38] - q[j, 36:38])
    error = float(np.linalg.norm(center - [x, 0]))
    # Require a downward center crossing and the entire ball to exit below.
    through = bool(error < LIMIT and z[j + 1 :].min() < HEIGHT - RADIUS)
    return float((j + fraction) * DT), error, through


def run(m, case, record=False, passive=False, policy=f):
    """Change only actuator setpoints after the specified grip perturbation."""
    d = mj.MjData(m)
    x = case["distance"]
    assert m.body("sports_hoop").pos[0] == x
    d.qpos[:], d.qvel[:], minimum = preload(m, policy)
    d.qpos[36:39] += case["offset"]
    start = d.qpos[36:39].copy()
    d.ctrl[:] = HOME
    mj.mj_forward(m, d)
    floor = m.geom("floor").id
    ball = m.geom("sports_ball").id
    goal = m.body("sports_hoop").id
    hands = [m.geom(s + "_rubber_hand_contact").id for s in SIDES]
    wrist = [k for k, b in enumerate(m.geom_bodyid) if "wrist_" in m.body(b).name and k not in hands]
    assert len(wrist) == 6
    ankles = [m.body(s + "_ankle_roll_link").id for s in SIDES]
    helmet = max(np.flatnonzero(m.geom_bodyid == m.body("torso_link").id), key=lambda k: m.geom_pos[k, 2])
    foot = pads(m)
    q = np.empty((STEPS + 1, m.nq))
    q[0] = d.qpos
    v = np.empty((STEPS + 1, m.nv))
    v[0] = d.qvel
    soles = np.empty((STEPS, 2, 3))
    actions = np.empty((STEPS, 29))
    forces = np.zeros((STEPS, 2))
    metal_gap = head_gap = 0.05
    on_floor = np.zeros(STEPS, int)
    body_hits = self_hits = illegal_floor = 0
    touched = {}
    contact_force = np.empty(6)
    for i in range(STEPS):
        d.ctrl[:] = HOME
        if not passive:
            policy(i * DT, d.ctrl, x, *start, d.qpos, d.qvel)
        actions[i] = d.ctrl
        mj.mj_step(m, d)
        q[i + 1] = d.qpos
        v[i + 1] = d.qvel
        soles[i] = d.xpos[ankles]
        if q[i, 36] < 0.77:
            for k in wrist:
                metal_gap = min(metal_gap, mj.mj_geomDistance(m, d, ball, k, metal_gap, None))
            head_gap = min(head_gap, mj.mj_geomDistance(m, d, ball, helmet, head_gap, None))
        for j, (ga, gb) in enumerate(d.contact.geom):
            if floor == ga or floor == gb:
                geom = gb if ga == floor else ga
                if geom in foot:
                    on_floor[i] += 1
                elif geom != ball:
                    illegal_floor += 1
            elif ga == ball or gb == ball:
                geom = gb if ga == ball else ga
                if geom in hands:
                    mj.mj_contactForce(m, d, j, contact_force)
                    forces[i, hands.index(geom)] += contact_force[0]
                elif m.geom_bodyid[geom] == goal:
                    touched.setdefault(m.geom(geom).name, i * DT)
                else:
                    body_hits += 1
            else:
                self_hits += 1
    # A positive normal force is stronger evidence than an overlapping mesh.
    loaded = forces > 1e-5
    left, right = [int(np.flatnonzero(mask)[-1]) + 1 if mask.any() else 0 for mask in loaded.T]
    end = max(left, right)
    gap = int((~loaded[:end].any(1)).sum())
    both = int(loaded[:end].all(1).sum())
    release = _release(m, q[end], v[end])
    crossing, error, made = _flight(q, x)
    peak = float(abs(v[:, 6:35]).max())
    drift = float(np.linalg.norm(soles[:, :, :2] - soles[0, :, :2], axis=2).max())
    tilt = float(np.max(2 * np.arcsin(np.clip(np.linalg.norm(q[:, 4:6], axis=1), 0, 1))))
    speed = float(np.linalg.norm(v[-1, :6]))
    airborne = int((on_floor == 0).sum())
    up = m.actuator_ctrlrange[:, 1]
    low = m.actuator_ctrlrange[:, 0]
    excess = float(max(0, np.max(actions - up), np.max(low - actions)))
    joint_error = float(max(0, np.max(q[:, 7:36] - up), np.max(low - q[:, 7:36])))
    clean = not any(k.startswith("rim_") or k == "backboard" for k in touched)
    contact_ok = bool(
        gap == 0
        and both > 200
        and not body_hits
        and not self_hits
        and not illegal_floor
        and metal_gap > 0
        and head_gap > 0
    )
    assert np.isfinite(q).all() and np.isfinite(v).all()
    released = bool(
        0.5 < end * DT < 0.8
        and left < right
        and release["spin"][1] < 0
        and release["velocity"][0] > 0
        and release["velocity"][2] > 0
        and release["release_height"] - RADIUS > release["crown"]
        and release["hand_behind"] > 0
        and release["finger_up"] > 0.30
        and release["wrist_height"] > release["crown"] > release["elbow_height"] - 0.05
    )
    recovered = bool(
        q[:, 2].min() > 0.62
        and tilt < 0.16
        and drift < 0.095
        and on_floor[-1] >= 6
        and speed < 0.025
        and excess < 1e-8
        and joint_error < 1e-3
        and peak < 32
    )
    row = dict(
        passed=bool(made and clean and contact_ok and released and recovered),
        made=made,
        clean=clean,
        overhand=released,
        grip=contact_ok,
        recovered=recovered,
        release=end * DT,
        guide_off=left * DT,
        cross=crossing,
        center_error=error,
        apex=float(q[:, 38].max()),
        preload_min_n=minimum.tolist(),
        hand_force_gap=gap,
        bilateral_time=both * DT,
        metal_gap=metal_gap,
        head_gap=head_gap,
        body_hits=body_hits,
        self_hits=self_hits,
        floor_hits=illegal_floor,
        rim_or_board=sorted(k for k in touched if k != "hoop_post"),
        post=touched.get("hoop_post"),
        peak_rate=peak,
        foot_drift=drift,
        airtime=airborne * DT,
        tilt=tilt,
        final_speed=speed,
        pads=int(on_floor[-1]),
        control_excess=excess,
        joint_excess=joint_error,
        **release,
    )
    return (row, q) if record else row
