"""Free-base G1 returning a fed volleyball with the two forearms together.

The policy uses elapsed seconds, a fresh copy of the standing servo vector
and measured initial ball x, closing speed, y and lateral speed. It predicts
arrival at the wrists under drag. Smooth ramps coordinate the crouch, yaw
to the incoming ball, two-arm extension and recovery. The controller has
no access to the vertical toss parameters. No state writes in play.
"""

import math
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np

from .policies.volleyball import f

ARENA = Path(__file__).resolve().parents[1] / "public" / "arena"
RADIUS, MASS, NET = 0.105, 0.27, 2.43
HALF_LENGTH, HALF_WIDTH = 9.0, 4.5
DRAG = 0.16  # Same linear velocity decay as src/arena/volleyball/flight.ts
DURATION = 4.2
SIDES = ("left", "right")
STRIKE = ("elbow_link", "wrist_roll_link", "wrist_pitch_link", "wrist_yaw_link", "rubber_hand_contact")
# Unchanging reset posture with bent knees, flexed elbows and a wide stance.
HOME = np.array(
    [
        -0.215,
        0.105,
        0,
        0.42,
        -0.205,
        -0.105,
        -0.215,
        -0.105,
        0,
        0.42,
        -0.205,
        0.105,
        0,
        0,
        -0.05,
        -0.55,
        0.05,
        -0.03,
        1.2,
        -0.3,
        0,
        0.34,
        -0.55,
        -0.05,
        0.03,
        1.2,
        0.3,
        0,
        -0.34,
    ]
)


def make():
    root = ET.parse(ARENA / "g1-basketball-dribble.xml").getroot()
    root.set("model", "G1 volleyball forearm pass")
    world = root.find("worldbody")
    world.remove(world.find("body[@name='sports_hoop']"))
    ball = world.find("body[@name='sports_ball']")
    ball.find("geom").set("size", str(RADIUS))
    # A 270 g, thin-shell sphere, freely translating and spinning.
    inertia = 2 * MASS * RADIUS**2 / 3
    ball.find("inertial").attrib.update(mass=str(MASS), diaginertia=" ".join([str(inertia)] * 3))
    ET.SubElement(
        world,
        "geom",
        name="net",
        type="box",
        size=".008 4.75 .5",
        pos=f"0 0 {NET - 0.5}",
        contype="2",
        conaffinity="4",
    )
    for side in (-1, 1):
        y = side * 4.78
        ET.SubElement(
            world,
            "geom",
            name=f"net_{side}",
            type="capsule",
            size=".03",
            fromto=f"0 {y} 0 0 {y} 2.5",
            contype="2",
            conaffinity="4",
        )

    contacts = root.find("contact")
    contacts.clear()
    # This 2 ms floor pair is from training/humanoid_pass/evaluate.py. Use the
    # same ball compliance against both rigid arms as a simulation assumption.
    surfaces = ["floor"]
    for side in SIDES:
        for link in STRIKE:
            name = side + "_" + link
            if link != "rubber_hand_contact":
                world.find(f".//body[@name='{name}']/geom").set("name", name)
            surfaces.append(name)
    for surface in surfaces:
        ET.SubElement(
            contacts,
            "pair",
            geom1=surface,
            geom2="sports_ball",
            condim="3",
            solref="-116000 -63",
            solimp=".95 .99 .001",
            friction=".7 .7 .015 .001 .001",
        )
    m = mj.MjModel.from_xml_string(ET.tostring(root, encoding="unicode"))
    assert (m.nq, m.nv, m.nu, m.neq) == (43, 41, 29, 0)
    m.dof_damping[35:38] = DRAG * MASS
    return m


@lru_cache(maxsize=4)
def _ready(m):
    """Physical settle under constant PD with the ball parked away."""
    d = mj.MjData(m)
    mj.mj_resetDataKeyframe(m, d, 0)
    d.qpos[36:39] = [6, 3, 1]
    d.ctrl[:] = d.qpos[7:36] = HOME
    d.qpos[0] = -2.5
    mj.mj_forward(m, d)
    pads = [m.geom(f"left_contact_{i}").id for i in range(4)]
    d.qpos[2] += 0.005 - d.geom_xpos[pads, 2].min()
    mj.mj_step(m, d, nstep=round(4 / m.opt.timestep))
    assert d.qpos[2] > 0.74 and np.linalg.norm(d.qvel[:6]) < 0.02
    return d.qpos[:36].copy(), d.qvel[:35].copy()


def cases(n=128, seed=741623):
    """Independent tosses aimed around the same fixed receive station.

    At the x=-2.14 plane, the target volume spans a 24 cm lane, 8 cm in
    height and 160 ms in arrival time. Solve backwards for a single launch.
    The policy receives only the initial horizontal velocity and position.
    """
    rng = np.random.default_rng(seed)
    bank = []
    for speed, y, t, z, vz, vy in rng.uniform(
        [4.6, -0.12, 0.70, 0.94, -0.45, -1.0], [5.9, 0.12, 0.86, 1.02, 0.45, 1.0], (n, 6)
    ):
        travel = -math.expm1(-DRAG * t) / DRAG
        bank.append(
            dict(
                x=float(speed * travel - 2.14),
                y=float(y - vy * travel),
                z=float(z + 9.81 * (t - travel) / DRAG - vz * travel),
                v=float(speed),
                vz=float(vz),
                vy=float(vy),
            )
        )
    return bank


def reset(m, case):
    d = mj.MjData(m)
    d.qpos[:36], d.qvel[:35] = _ready(m)
    d.ctrl[:] = HOME
    d.qpos[36:43] = case["x"], case["y"], case["z"], 1, 0, 0, 0
    d.qvel[35:38] = -case["v"], case.get("vy", 0.0), case["vz"]
    mj.mj_forward(m, d)
    return d


def run(model, case, record=False, passive=False, policy=f):
    m = model
    d = reset(m, case)
    # The only observation is a horizontal position and velocity sample at t=0.
    inputs = float(d.qpos[36]), -float(d.qvel[35]), float(d.qpos[37]), float(d.qvel[36])
    dt = m.opt.timestep
    steps = round(DURATION / dt)
    ball = m.geom("sports_ball").id
    floor = m.geom("floor").id
    net = {m.geom(n).id for n in ("net", "net_1", "net_-1")}
    pads = {m.geom(f"{s}_contact_{j}").id for s in SIDES for j in range(4)}
    arms = {m.geom(s + "_" + link).id: s + "_" + link for s in SIDES for link in STRIKE}
    feet = [m.body(s + "_ankle_roll_link").id for s in SIDES]
    start = d.xpos[feet, :2].copy()
    hands = [m.geom(s + "_rubber_hand_contact").id for s in SIDES]
    q = np.empty((steps + 1, m.nq)) if record else None
    if record:
        q[0] = d.qpos
    hit = last = release = entry = entry_gap = cross = clearance = landing = land_time = None
    links = set()
    fault = net_hit = False
    min_height = min_gap = 1.0
    max_tilt = peak = slip = joint_speed = 0.0
    episodes = 0
    min_pads = len(pads)
    surface = m.actuator_ctrlrange
    prev = d.qpos[36:39].copy()
    for i in range(steps):
        if not passive:
            a = HOME.copy()
            policy(i * dt, a, *inputs)
            d.ctrl[:] = a
            if np.any(a < surface[:, 0]) or np.any(a > surface[:, 1]):
                raise ValueError("servo target outside G1 limits")
        mj.mj_step(m, d)
        if record:
            q[i + 1] = d.qpos
        now = (i + 1) * dt
        pos = d.qpos[36:39]
        min_height = min(min_height, float(d.qpos[2]))
        max_tilt = max(max_tilt, 2 * math.asin(min(1.0, math.hypot(*d.qpos[4:6]))))
        slip = max(slip, float(np.linalg.norm(d.xpos[feet, :2] - start, axis=1).max()))
        # The original hand geoms collide with the ball only. Verify their hulls
        # remain disjoint even when the wrists come together to form a platform.
        min_gap = min(min_gap, mj.mj_geomDistance(m, d, *hands, 1.0, None))
        joint_speed = max(joint_speed, float(np.abs(d.qvel[6:35]).max()))
        support = {g for a, b in d.contact.geom if floor in (a, b) for g in (a, b) if g in pads}
        min_pads = min(min_pads, len(support))
        if landing is None:
            if prev[0] * pos[0] <= 0 and pos[0] != prev[0]:
                alpha = -prev[0] / (pos[0] - prev[0])
                z = prev[2] + alpha * (pos[2] - prev[2])
                y = prev[1] + alpha * (pos[1] - prev[1])
                if abs(y) + RADIUS >= HALF_WIDTH:
                    fault = True
                if prev[0] > 0 and entry is None:
                    entry, entry_gap = float((i + alpha) * dt), float(z - NET - RADIUS)
                elif prev[0] < 0 and cross is None:
                    cross, clearance = float((i + alpha) * dt), float(z - NET - RADIUS)
            if hit is not None:
                peak = max(peak, float(pos[2]))
            if ball in d.contact.geom:
                for contact in d.contact:
                    u, v = contact.geom
                    if contact.dist > 0 or ball not in (u, v):
                        continue
                    other = v if u == ball else u
                    if other == floor:
                        landing = pos[:2].tolist()
                        land_time = float(now)
                    elif other in arms:
                        if last is None or now - last > 0.012:
                            episodes += 1
                        if hit is None:
                            hit = float(now)
                        last = float(now)
                        release = d.qvel[35:38].tolist()
                        links.add(arms[other])
                    else:
                        fault = True
                        net_hit |= other in net
        prev[:] = pos
    end_pads = len(support)
    end_speed = float(np.linalg.norm(d.qvel[:6]))
    end_tilt = 2 * math.asin(min(1.0, math.hypot(*d.qpos[4:6])))
    valid = not d.warning.number.any() and np.isfinite(d.qpos).all() and abs(d.time - DURATION) < 1e-6
    recovered = bool(
        valid
        and min_pads
        and slip < 0.02
        and min_height >= 0.68
        and max_tilt <= 0.25
        and d.qpos[2] >= 0.74
        and end_tilt < 0.15
        and end_speed < 0.1
        and end_pads >= 6
    )
    both = all(any(g.startswith(s + "_") for g in links) for s in SIDES)
    returned = bool(
        not fault
        and episodes == 1
        and both
        and entry is not None
        and cross is not None
        and landing is not None
        and entry < hit <= last < cross < land_time
        and min(entry_gap, clearance) > 0
        and RADIUS < landing[0] < HALF_LENGTH - RADIUS
        and abs(landing[1]) + RADIUS < HALF_WIDTH
    )
    row = dict(
        passed=returned and recovered and min_gap >= 0,
        returned=returned,
        recovered=recovered,
        contact=hit,
        hit=hit,
        release=last,
        velocity=release,
        contacts=sorted(links),
        episodes=episodes,
        entry=entry,
        entry_clearance=entry_gap,
        cross=cross,
        clearance=clearance,
        net_hit=bool(net_hit),
        fault=bool(fault),
        landing=landing,
        land_time=land_time,
        peak=peak,
        min_height=min_height,
        max_tilt=max_tilt,
        end_speed=end_speed,
        end_tilt=end_tilt,
        end_pads=end_pads,
        hand_gap=min_gap,
        max_ankle_drift=slip,
        peak_joint_speed=joint_speed,
        min_pads=min_pads,
    )
    return (row, q) if record else row
