"""Free-base G1 forehand return. The palm mount fixes only the grip.

The equipment and contact pairs come from the project's table-tennis lab.
The original 29 G1 position servos run at 500 Hz against a 4 kHz solver.
Each forehand drill starts with an incoming ball on the opponent's side.
Gravity, drag and collisions determine the rest of the flight.
"""

import math
from pathlib import Path
from xml.etree import ElementTree as ET

import mujoco as mj
import numpy as np

from .policies.tabletennis import f

ARENA = Path(__file__).resolve().parents[1] / "public/arena"
DT = 0.00025
DURATION = 2.2
SEED = 730000
LOW = (4.75, -0.60, 1.132, 1.13)
HIGH = (6.05, -0.36, 1.168, 1.37)
DRAG = 0.5 * 1.225 * 0.47 * math.pi * 0.02**2
# Static guard, shared by the active and passive runs. Eight sole pads carry
# the weight across a staggered stance. The ready angles include PD preload.
HOME = np.array(
    [
        -0.416,
        0.094,
        -0.044,
        0.694,
        -0.245,
        -0.122,
        -0.263,
        -0.219,
        -0.163,
        0.697,
        -0.405,
        0.151,
        -0.07,
        -0.002,
        0.079,
        -0.406,
        0.302,
        -0.179,
        -0.303,
        0,
        -0.001,
        0,
        -0.327,
        -0.344,
        -0.042,
        -0.264,
        -0.41,
        0.129,
        -0.24,
    ]
)
# Settled joint state of the same guard, in the XML's qpos order.
START = np.array(
    [
        -1.889614,
        -0.000071,
        0.744851,
        1,
        0.000105,
        0.000324,
        0.000186,
        -0.440465,
        0.11092,
        -0.053864,
        0.700279,
        -0.261744,
        -0.121919,
        -0.258326,
        -0.240283,
        -0.150864,
        0.71693,
        -0.42227,
        0.150983,
        -0.070002,
        0.000314,
        0.100133,
        -0.399741,
        0.30011,
        -0.180443,
        -0.299825,
        0.000006,
        -0.000351,
        -0.00012,
        -0.320173,
        -0.340298,
        -0.040398,
        -0.259884,
        -0.409599,
        0.12997,
        -0.239653,
    ]
)


def make():
    root = ET.parse(ARENA / "g1-badminton.xml").getroot()
    tt = ET.parse(ARENA / "table-tennis/g1-table-tennis.xml")
    root.set("model", "G1 table tennis standing forehand")
    root.find("option").set("timestep", tt.find("option").get("timestep"))
    world = root.find("worldbody")
    wrist = world.find('.//body[@name="right_wrist_yaw_link"]')
    wrist.remove(wrist.find('body[@name="sports_racket"]'))
    for name in ("sports_net", "sports_shuttle"):
        world.remove(world.find(f'body[@name="{name}"]'))
    gear = tt.find("worldbody")
    paddle = gear.find('body[@name="sports_racket"]')
    paddle.remove(paddle.find("freejoint"))
    paddle.set("pos", ".111 -.003 0")
    # A shakehand grip. The face normal is local +z, handle axis local +x.
    paddle.set("quat", ".644201666 -.644201666 .291554821 -.291554821")
    wrist.append(paddle)
    # Rotate the original table to put the net at x=0 and the robot at x<0.
    table = ET.SubElement(world, "body", name="table", pos="-2.2 0 0", quat="1 0 0 -1")
    for geom in gear.findall("geom"):
        if geom.get("name").startswith("table"):
            table.append(geom)
    world.append(gear.find('body[@name="sports_ball"]'))
    pairs = ET.SubElement(root, "contact")
    for pair in tt.findall("contact/pair"):
        pairs.append(pair)
    m = mj.MjModel.from_xml_string(ET.tostring(root, encoding="unicode"))
    assert (m.nq, m.nv, m.nu, m.neq, m.npair, m.opt.timestep) == (43, 41, 29, 0, 3, DT)
    return m


def cases(n=128, seed=SEED):
    rng = np.random.default_rng(seed)
    feeds = rng.uniform(LOW, HIGH, (n, 4))
    return [dict(v=float(v), y=float(y), z=float(z), vz=float(vz)) for v, y, z, vz in feeds]


def reset(m, case):
    d = mj.MjData(m)
    d.qpos[:36] = START
    d.qpos[3:7] /= np.linalg.norm(d.qpos[3:7])
    d.qpos[36:43] = [1.4, case["y"], case["z"], 1, 0, 0, 0]
    d.qvel[35:38] = [-case["v"], 0, case["vz"]]
    d.ctrl[:] = HOME
    mj.mj_forward(m, d)
    return d


def run(model, case, record=False, passive=False, policy=f, until=DURATION):
    """Return the full episode score and optionally qpos at every physics step.

    The controller sees the ball's initial closing speed and lateral position.
    Its first 42 weights map swing phase, lane and speed to the seven
    racket-arm joints. The last 16 shift the legs, waist and free arm.
    Both timing and amplitude are computed entirely inside the policy.
    """
    m = model
    d = reset(m, case)
    ball = m.body("sports_ball").id
    badge = m.geom("table_tennis_ball").id
    bat = m.site("racket_center").id
    faces = {m.geom("paddle_" + color).id for color in ("red", "black")}
    table = m.geom("tabletop").id
    net = {m.geom(n).id for n in ("table_net", "table_net_post_0", "table_net_post_1")}
    floor = m.geom("floor").id
    pads = {m.geom(f"{side}_contact_{i}").id for side in ("left", "right") for i in range(4)}
    sole = np.zeros((m.ngeom, m.ngeom), bool)
    sole[floor, list(pads)] = sole[list(pads), floor] = True
    furniture = set(np.flatnonzero(m.geom_bodyid == m.body("table").id))
    shoes = [m.body(f"{side}_ankle_roll_link").id for side in ("left", "right")]
    start = d.xpos[shoes].copy()
    steps = round(until / DT)
    track = np.empty((steps + 1, m.nq)) if record else None
    if record:
        track[0] = d.qpos
    entry = in_gap = hit = cross = clearance = land_time = center_error = racket_speed = None
    incoming, landing, face = [], None, None
    impacts = 0
    prev_paddle = prev_table = False
    net_hit = illegal = equipment = self_hit = False
    min_height, max_tilt, foot_drift, outbound = 1.0, 0.0, 0.0, 0.0
    limit_excess = peak_rate = peak_force_fraction = 0.0
    min_pads = 8
    cmd_lo, cmd_hi = m.actuator_ctrlrange.T
    joint_lo, joint_hi = m.jnt_range[1:30].T
    force_hi = m.actuator_forcerange[:, 1]
    pos = d.qpos[36:39]
    vel = d.qvel[35:38]
    rot = d.qvel[38:41]
    force = d.xfrc_applied[ball]
    for tick in range(steps):
        if not passive and tick % 8 == 0:
            u = HOME.copy()
            policy(tick * DT, u, case["v"], case["y"])
            limit_excess = max(limit_excess, float((cmd_lo - u).max()), float((u - cmd_hi).max()))
            d.ctrl[:] = u
        x, _, z = pos
        force[:3] = -DRAG * math.sqrt(vel @ vel) * vel
        force[3:] = -1e-8 * rot
        mj.mj_step(m, d)
        if record:
            track[tick + 1] = d.qpos
        now = (tick + 1) * DT
        if tick % 8 == 0:
            max_tilt = max(max_tilt, 2 * math.asin(min(1.0, math.hypot(d.qpos[4], d.qpos[5]))))
            min_height = min(min_height, float(d.qpos[2]))
            foot_drift = max(foot_drift, float(np.linalg.norm(d.xpos[shoes] - start, axis=1).max()))
            q = d.qpos[7:36]
            limit_excess = max(limit_excess, float((joint_lo - q).max()), float((q - joint_hi).max()))
            peak_rate = max(peak_rate, float(np.abs(d.qvel[6:35]).max()))
            peak_force_fraction = max(
                peak_force_fraction, float((np.abs(d.actuator_force) / force_hi).max())
            )
        if x > 0 >= pos[0] or x < 0 <= pos[0]:
            gap = float(z + x / (x - pos[0]) * (pos[2] - z) - 0.9125 - 0.02)
            if x > 0 and entry is None:
                entry, in_gap = now, gap
            elif x < 0 and hit and cross is None:
                cross, clearance = now, gap
        if hit and landing is None:
            outbound = max(outbound, float(vel[0]))
        on_bat = on_table = False
        # Check body collisions for the entire episode. Stop grading the
        # ball after the return lands. Debounce multi-tick contact episodes.
        pairs = d.contact.geom
        normal = sole[pairs[:, 0], pairs[:, 1]]
        min_pads = min(min_pads, int(normal.sum()))
        if not normal.all():
            for k in np.flatnonzero(~normal):
                c = d.contact[int(k)]
                if c.dist > 0:
                    continue
                if badge not in c.geom:
                    if c.geom1 in furniture or c.geom2 in furniture:
                        equipment = True
                    else:
                        self_hit = True
                elif landing is None:
                    other = int(c.geom1 + c.geom2 - badge)
                    if other in net:
                        net_hit = True
                    elif other == table and abs(c.frame[2]) > 0.9 and pos[2] > 0.75:
                        on_table = True
                        if not prev_table:
                            if hit is None:
                                incoming.append([now, float(pos[0]), float(pos[1])])
                            else:
                                landing, land_time = pos[:2].tolist(), now
                    elif other in faces:
                        if not prev_paddle and not on_bat:
                            impacts += 1
                        on_bat = True
                        if hit is None:
                            hit, face = now, m.geom(other).name
                            twist = np.empty(6)
                            mj.mj_objectVelocity(m, d, mj.mjtObj.mjOBJ_SITE, bat, twist, 0)
                            racket_speed = float(np.linalg.norm(twist[3:]))
                            offset = d.geom_xmat[other].reshape(3, 3).T @ (c.pos - d.site_xpos[bat])
                            center_error = math.hypot(offset[0], offset[1])
                    else:
                        illegal = True
        prev_paddle, prev_table = on_bat, on_table
    feet = set()
    for c in d.contact:
        if floor in c.geom and c.dist <= 0:
            feet.update(pads.intersection(c.geom))
    speed = float(np.linalg.norm(d.qvel[:6]))
    valid = bool(
        np.isfinite(d.qpos).all() and abs(d.time - until) < DT and not any(w.number for w in d.warning)
    )
    final_pose_error = float(np.abs(d.qpos[7:36] - START[7:36]).max())
    recovered = bool(
        valid
        and min_height > 0.7
        and max_tilt < 0.16
        and speed < 0.15
        and len(feet) >= 6
        and min_pads >= 2
        and foot_drift < 0.01
        and final_pose_error < 0.08
    )
    returned = bool(
        entry
        and in_gap > 0
        and len(incoming) == 1
        and -1.37 < incoming[0][1] < 0
        and abs(incoming[0][2]) <= 0.7625
        and impacts == 1
        and not illegal
        and not net_hit
        and not equipment
        and hit
        and cross
        and clearance > 0
        and landing
        and 0 < landing[0] <= 1.37
        and abs(landing[1]) <= 0.7625
        and entry < incoming[0][0] < hit < cross < land_time
    )
    active = bool(racket_speed and racket_speed > 0.25)
    row = dict(
        passed=returned and active and recovered and not self_hit and not limit_excess,
        returned=returned,
        recovered=recovered,
        active=active,
        contact=hit,
        face=face,
        impacts=impacts,
        entry=entry,
        in_clearance=in_gap,
        incoming=incoming,
        cross=cross,
        clearance=clearance,
        landing=landing,
        land_time=land_time,
        center_error=center_error,
        racket_speed=racket_speed,
        outbound=outbound,
        net_hit=net_hit,
        illegal=illegal,
        equipment=equipment,
        self_hit=self_hit,
        limit_excess=limit_excess,
        peak_rate=peak_rate,
        peak_force_fraction=peak_force_fraction,
        min_height=min_height,
        max_tilt=max_tilt,
        foot_drift=foot_drift,
        min_pads=min_pads,
        final_speed=speed,
        final_pose_error=final_pose_error,
        pads=len(feet),
    )
    return (row, track) if record else row
