"""A free-standing G1 strikes a size-5 football into a 3 × 2 m practice goal.

The controller sees elapsed seconds, the original 29 position targets, the
measured ball setup in metres, and the raw position and velocity vectors.
The ball moves only through MuJoCo contacts and gravity. Its launch, flight,
the net, and the robot's return to standing are part of the same simulation.
"""

import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np

from .policies.soccer import f

ARENA = Path(__file__).resolve().parents[1] / "public" / "arena"
# The G1's floor pads leave the toe empty. These 91 support points (mm) come
# from the project G1's right_ankle_roll_link.STL, mirrored for the left shoe.
# The new convex hulls only collide with sports balls. Original sole pads,
# inertias, free root, gains, torque limits and ground contacts stay in place.
_FOOT = """118 32 -35 -65 -5 -35 109 -35 -35 40 3 23 -41 14 17 142 -4 -21
-27 -25 8 -42 29 -35 -41 -30 -35 -52 -13 6 141 -8 -35 131 23 -20 39 -20 17 34 22 14
-59 17 -20 124 -28 -21 138 18 -35 -33 -12 20 -60 18 -35 47 37 -29 -28 25 6 133 -24 -35
-56 -22 -28 -58 7 -2 106 33 -21 47 -37 -31 47 37 -35 -57 -21 -35 -46 25 -9 140 12 -21
-43 -7 18 137 -18 -21 -46 -25 -9 38 -12 22 99 -34 -21 97 37 -35 -41 -17 13 38 13 22
-50 16 6 -61 -8 -9 47 -38 -35 142 6 -35 -26 6 21 -65 6 -29 129 27 -35 -52 7 9 -65 5 -35
-51 25 -28 -54 -19 -9 139 -16 -35 -51 26 -35 120 31 -27 121 -32 -35 -36 -29 -11 22 -26 7
-36 29 -12 16 27 6 -41 23 4 139 1 -18 89 -37 -35 -26 21 13 -41 -14 17 123 28 -21 -49 -27 -35
-62 -14 -29 -56 -3 4 -64 0 -20 -43 7 18 -48 -19 5 110 35 -35 137 -11 -18 -63 -13 -35
-53 21 -9 -29 -19 15 -58 14 -9 85 35 -21 -38 -24 3 142 -4 -35 136 19 -21 132 -23 -21
-33 13 19 114 -31 -21 140 -12 -21 120 32 -35 137 11 -18 -26 -7 21 -48 -11 13 -32 21 11
39 20 17 142 6 -21 -48 12 12"""


def world(foam=False):
    src = ET.parse(ARENA / "g1-basketball-dribble.xml").getroot()
    src.set("model", "G1 foam dodge" if foam else "G1 goal kick")
    w = src.find("worldbody")
    w.remove(w.find("body[@name='sports_hoop']"))
    for side, sign in [("left", "-"), ("right", "")]:
        name = f"{side}_boot"
        foot = w.find(f".//body[@name='{side}_ankle_roll_link']")
        if not foam:
            # Keep floor and robot contacts unchanged. Exclude the football
            # from the embedded pads so only the outside of the boot hits it.
            for pad in foot.findall("geom[@class='foot']"):
                pad.set("contype", "8")
                pad.set("conaffinity", "9")
        ET.SubElement(src.find("asset"), "mesh", name=name, vertex=_FOOT, scale=f".001 {sign}.001 .001")
        ET.SubElement(
            foot,
            "geom",
            name=name,
            type="mesh",
            mesh=name,
            mass="0",
            contype="2",
            conaffinity="4",
            friction=".65 .008 .02",
        )
    body = w.find("body[@name='sports_ball']")
    original = ET.parse(ARENA / ("g1-foam-dodgeball-defense.xml" if foam else "g1-soccer-ground.xml"))
    label = "foam_ball" if foam else "soccer_ball"
    ball = original.find(f".//geom[@name='{label}']")
    ball.set("contype", "4")
    ball.set("conaffinity", "3")
    body.remove(body.find("geom"))
    body.remove(body.find("inertial"))
    body.append(ball)
    contact = src.find("contact")
    contact.clear()
    if not foam:
        body.append(original.find(".//body[@name='soccer_ball_body']/inertial"))
        contact.append(original.find(".//pair[@geom2='soccer_ball']"))
        for name, endpoints in [
            ("post_l", "5 1.54 0 5 1.54 2.04"),
            ("post_r", "5 -1.54 0 5 -1.54 2.04"),
            ("bar", "5 -1.54 2.04 5 1.54 2.04"),
        ]:
            ET.SubElement(w, "geom", name=name, type="capsule", fromto=endpoints, size=".04")
        # Soft catching surface at x=5.85 m. Thickness allows the ball to
        # deflect it while decelerating without crossing the back face.
        ET.SubElement(
            w,
            "geom",
            name="backstop",
            type="box",
            pos="6 0 1",
            size=".15 1.54 1.04",
            solref=".055 1",
            priority="2",
            rgba=".5 .5 .5 .18",
        )
    return src


def make():
    return mj.MjModel.from_xml_string(ET.tostring(world(), encoding="unicode"))


@lru_cache(maxsize=4)
def ready(m):
    """Let the robot settle under its own weight before saving the start state."""
    d = mj.MjData(m)
    mj.mj_resetDataKeyframe(m, d, 0)
    d.qpos[36:39] = [3, 2, 0.11]
    d.ctrl[:12] = [-0.15, 0, 0, 0.3, -0.15, 0] * 2
    d.qpos[7:19] = d.ctrl[:12]
    d.qpos[2] = 0.786
    mj.mj_step(m, d, nstep=1500)
    return d.qpos[:36].copy(), d.qvel[:35].copy(), d.ctrl.copy()


DURATION = 3.0
GOAL_X = 5.0
RADIUS = 0.11


def cases(n=128, seed=5172406):
    """Free, resting footballs at continuous offsets ahead of the right foot."""
    rng = np.random.default_rng(seed)
    return [
        dict(x=float(x), y=float(y))
        for x, y in rng.uniform([0.300, -0.183], [0.375, -0.063], size=(n, 2))
    ]


def run(model, case, record=False, passive=False, policy=f):
    """Roll out both the kick and recovery, optionally logging every qpos."""
    m = model
    d = mj.MjData(m)
    q, v0, home = ready(m)
    d.qpos[:36] = q
    d.qvel[:35] = v0
    x, y = case["x"], case["y"]
    d.qpos[36:39] = [x, y, RADIUS]
    d.qpos[39:] = [1, 0, 0, 0]
    d.ctrl[:] = home
    mj.mj_forward(m, d)

    ball = m.geom("soccer_ball").id
    boot = m.geom("right_boot").id
    floor = m.geom("floor").id
    net = m.geom("backstop").id
    frame = {m.geom(s).id for s in ("post_l", "post_r", "bar")}
    pads = [m.geom(f"{s}_contact_{i}").id for s in ("left", "right") for i in range(4)]
    left = m.body("left_ankle_roll_link").id
    ankle = m.body("right_ankle_roll_link").id
    plant = d.xpos[left, :2].copy()
    dt = m.opt.timestep
    steps = round(DURATION / dt)
    if record:
        trace = np.empty((steps + 1, m.nq))
        trace[0] = d.qpos
    hit = first = cross = target = arrival = None
    strike_speed = load = None
    speed = peak = max_shift = plant_drift = windup = follow = 0.0
    launch = None
    previous_hit = -1.0
    impacts = 0
    other = post = False
    min_height = 1.0
    tilt = max_tilt = 0.0
    steady = 0.0
    for i in range(steps):
        t = i * dt
        if not passive:
            d.ctrl[:] = home
            policy(t, d.ctrl, x, y, d.qpos, d.qvel)
        prev = d.qpos[36:39].copy()
        mj.mj_step(m, d)
        if record:
            trace[i + 1] = d.qpos
        pos = d.qpos[36:39]
        if prev[0] < GOAL_X + RADIUS <= pos[0] and cross is None:
            u = (GOAL_X + RADIUS - prev[0]) / (pos[0] - prev[0])
            cross = float(t + dt * u)
            target = (prev[1:] + u * (pos[1:] - prev[1:])).tolist()
        if arrival is None:
            peak = max(peak, pos[2])
        if pos[0] < 1.0:
            velocity = d.qvel[35:38]
            if velocity[0] > speed:
                launch = velocity.tolist()
                speed = float(velocity[0])
        ids = d.contact.geom
        if np.any(ids == ball):
            for j in np.flatnonzero((ids == ball).any(axis=1)):
                peer = int(ids[j].sum() - ball)
                if peer == floor:
                    continue
                if peer == boot:
                    if hit is None:
                        hit = float(t)
                        first = m.geom(peer).name
                        # Rigid-body point velocity at the first actual impact.
                        twist = np.empty(6)
                        mj.mj_objectVelocity(m, d, mj.mjtObj.mjOBJ_GEOM, boot, twist, 0)
                        arm = d.contact[j].pos - d.geom_xpos[boot]
                        point = twist[3:] + np.cross(twist[:3], arm)
                        strike_speed = float(np.linalg.norm(point))
                        load = 0.0
                        force = np.empty(6)
                        for index, ct in enumerate(d.contact):
                            if floor in ct.geom and ct.geom.sum() - floor in pads[:4]:
                                mj.mj_contactForce(m, d, index, force)
                                load += float(force[0])
                    if t - previous_hit > 0.01:
                        impacts += 1
                    previous_hit = t
                elif peer in frame:
                    post = True
                elif peer == net:
                    if arrival is None:
                        arrival = float(t)
                else:
                    other = True

        min_height = min(min_height, d.qpos[2])
        max_shift = max(max_shift, d.qpos[1])
        windup = min(windup, d.xpos[ankle, 0])
        follow = max(follow, d.xpos[ankle, 0])
        if i % 4 == 0 or i == steps - 1:
            plant_drift = max(plant_drift, np.linalg.norm(d.xpos[left, :2] - plant))
            tilt = float(2 * np.arcsin(min(1.0, np.linalg.norm(d.qpos[4:6]))))
            max_tilt = max(max_tilt, tilt)
        if t > DURATION - 0.25:
            steady = max(steady, np.linalg.norm(d.qvel[:6]))
    feet = len(
        {int(c.geom.sum() - floor) for c in d.contact if c.dist <= 0 and floor in c.geom}.intersection(
            pads
        )
    )
    final_speed = float(np.linalg.norm(d.qvel[:6]))
    valid = (
        np.isfinite(d.qpos).all()
        and not any(w.number for w in d.warning)
        and abs(d.time - DURATION) < 1e-5
    )
    recovered = bool(
        valid
        and d.qpos[2] > 0.74
        and tilt < 0.15
        and steady < 0.10
        and feet >= 6
        and min_height > 0.65
        and plant_drift < 0.05
    )
    goal = bool(
        hit is not None
        and impacts == 1
        and not other
        and not post
        and cross
        and hit < cross
        and abs(target[0]) < 1.5 - RADIUS
        and 0 < target[1] < 2 - RADIUS
        and arrival
        and arrival > cross
    )
    row = dict(
        passed=goal and recovered,
        goal=goal,
        recovered=recovered,
        contact=hit,
        first=first,
        impacts=impacts,
        boot_speed=strike_speed,
        plant_force=load,
        launch=launch,
        outbound=speed,
        peak=float(peak),
        cross=cross,
        target=target,
        net=arrival,
        post=post,
        off_boot=other,
        windup=float(windup),
        follow=float(follow),
        shift=float(max_shift),
        plant_drift=float(plant_drift),
        min_height=float(min_height),
        max_tilt=max_tilt,
        final_height=float(d.qpos[2]),
        final_tilt=tilt,
        final_speed=final_speed,
        last_quarter_peak_speed=float(steady),
        pads=feet,
    )
    return (row, trace) if record else row
