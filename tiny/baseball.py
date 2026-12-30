"""Right-handed batting practice on a free-base, 29-motor G1.

The bat is attached to the right wrist. Two compliant point constraints on the
left hand form a grip which allows the hand to turn about the shaft. Both arms
carry the bat and absorb its recoil. There are no finger actuators.

Five overlapping phases drive an initial coil, leg drive, swing and finish.
The compact policy predicts a pitch at x=.15 from one raw launch sample. It
adjusts the waist and shoulders to the expected height and damps residual sway
with measured base velocity. All actions are ordinary position-servo targets.
"""

import math
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np

from .policies.baseball import f

ARENA = Path(__file__).resolve().parents[1] / "public" / "arena"
SOURCE = ARENA / "g1-basketball-dribble.xml"
RADIUS, MASS = 0.0366, 0.145
# Linearized air resistance near practice speed, applied only to translation.
DRAG = 0.08
DT, CONTROL_STEPS, DURATION = 0.0005, 4, 3.24
SEED = 431620
SIDES = ("left", "right")
# Youth-size practice bat, measured along its +Z axis from the knob.
LENGTH, BAT_MASS, BARREL_RADIUS, HANDLE_RADIUS = 0.78, 0.55, 0.032, 0.014
SWEET = 0.658
POINT = np.array([0.086, 0.196])
# Clasp center and shaft direction expressed in the two local wrist frames.
GRIP = np.array([[0.099, -0.031, 0.0], [0.099, 0.031, 0.0]])
AXES = np.array(
    [
        [math.sin(0.32) * math.cos(0.18), side * math.sin(0.18), math.cos(0.32) * math.cos(0.18)]
        for side in (1, -1)
    ]
)
HOME = np.array(
    [
        -0.3905,
        0.219,
        0,
        0.665,
        -0.2745,
        -0.219,
        -0.3905,
        -0.219,
        0,
        0.665,
        -0.2745,
        0.219,
        -0.12,
        -0.025,
        0.075,
        -1.26961,
        0.60255,
        -0.95277,
        -0.25372,
        -0.94254,
        0.41815,
        -0.26971,
        -0.36052,
        -0.36863,
        -0.28487,
        -0.67869,
        1.09673,
        0.29786,
        0.31719,
    ]
)


def _vec(x):
    return " ".join(map(str, x))


def make():
    root = ET.parse(SOURCE).getroot()
    root.set("model", "G1 two-hand batting practice")
    root.find("option").set("timestep", str(DT))
    world = root.find("worldbody")
    world.remove(world.find("body[@name='sports_hoop']"))
    ball = world.find("body[@name='sports_ball']")
    inertia = 0.4 * MASS * RADIUS**2
    ball.find("inertial").attrib.update(mass=str(MASS), diaginertia=_vec([inertia] * 3))
    ball.find("geom").attrib.update(size=str(RADIUS), friction=".35 .003 .001", rgba=".95 .95 .9 1")
    left, right = [world.find(f".//body[@name='{s}_wrist_yaw_link']") for s in SIDES]
    z = AXES[1]
    x = np.array([1.0, 0.0, 0.0]) - z[0] * z
    x /= np.linalg.norm(x)
    quat = np.empty(4)
    mj.mju_mat2Quat(quat, np.column_stack((x, np.cross(z, x), z)).ravel())
    bat = ET.SubElement(
        right, "body", name="sports_bat", quat=_vec(quat), pos=_vec(GRIP[1] - POINT[1] * z)
    )
    ET.SubElement(bat, "inertial", pos="0 0 .49", mass=str(BAT_MASS), diaginertia=".025 .025 .00019")
    props = dict(contype="2", conaffinity="5", friction=".4 .003 .001")
    ET.SubElement(
        bat, "geom", name="bat_knob", type="cylinder", size=".023 .007", pos="0 0 .007", **props
    )
    ET.SubElement(
        bat, "geom", name="bat_handle", type="cylinder", size=".014 .1505", pos="0 0 .1645", **props
    )
    taper = [
        [r * math.cos(t), r * math.sin(t), h]
        for r, h in ((0.014, 0.315), (0.032, 0.565))
        for t in np.arange(24) * math.pi / 12
    ]
    ET.SubElement(root.find("asset"), "mesh", name="bat_taper", vertex=_vec(np.ravel(taper)))
    ET.SubElement(bat, "geom", name="bat_taper", type="mesh", mesh="bat_taper", **props)
    ET.SubElement(
        bat,
        "geom",
        name="bat_barrel",
        type="capsule",
        size=str(BARREL_RADIUS),
        fromto="0 0 .565 0 0 .748",
        **props,
    )
    for tag, distance in [
        ("knob", 0.0),
        ("gripL", POINT[0]),
        ("gripR", POINT[1]),
        ("sweet", SWEET),
        ("tip", LENGTH),
    ]:
        ET.SubElement(bat, "site", name=tag, pos=f"0 0 {distance}", size=".002")
    for i, hand in enumerate((left, right)):
        ET.SubElement(hand, "site", name=("palmL", "palmR")[i], pos=_vec(GRIP[i]), size=".002")
    # Neither end of the grip is anchored to the world.
    eq = ET.SubElement(root, "equality")
    for j, offset in enumerate((-0.03, 0.03)):
        ET.SubElement(left, "site", name=f"clamp{j}", size=".002", pos=_vec(GRIP[0] + offset * AXES[0]))
        ET.SubElement(bat, "site", name=f"shaft{j}", size=".002", pos=f"0 0 {POINT[0] + offset}")
        ET.SubElement(
            eq,
            "connect",
            name=f"hold{j}",
            site1=f"clamp{j}",
            site2=f"shaft{j}",
            solref=".005 1",
            solimp=".85 .95 .002",
        )
    contacts = root.find("contact")
    contacts.clear()
    ET.SubElement(
        contacts,
        "pair",
        geom1="sports_ball",
        geom2="floor",
        condim="3",
        solref=".009 .38",
        solimp=".95 .99 .001",
        friction=".4 .4 .001 .001 .001",
    )
    ET.SubElement(
        contacts,
        "pair",
        geom1="sports_ball",
        geom2="bat_barrel",
        condim="3",
        solref="-800000 -360",
        solimp=".95 .99 .001",
        friction=".35 .35 .002 .001 .001",
    )
    m = mj.MjModel.from_xml_string(ET.tostring(root, encoding="unicode"))
    assert (m.nq, m.nv, m.nu, m.neq) == (43, 41, 29, 2)
    # MuJoCo resolves the XML dampratio against the loaded inertia at compile
    # time. Preserve the original G1's numerical servo gains with the bat on.
    source = mj.MjModel.from_xml_path(str(SOURCE))
    m.actuator_biasprm[:, 2] = source.actuator_biasprm[:, 2]
    m.dof_damping[35:38] = DRAG * MASS
    return m


def _pads(m):
    return [m.geom(f"{s}_contact_{i}").id for s in SIDES for i in range(4)]


@lru_cache(maxsize=4)
def ready(m):
    """Settle the loaded wrists and both feet under the unchanging guard command."""
    d = mj.MjData(m)
    d.qpos[:2] = (0.0, 0.8)
    d.qpos[3:7] = (math.sqrt(0.5), 0, 0, -math.sqrt(0.5))
    d.qpos[7:36] = d.ctrl[:] = HOME
    d.qpos[36:39] = (6, 3, 1)
    mj.mj_forward(m, d)
    d.qpos[2] += 0.005 - d.geom_xpos[_pads(m), 2].min()
    mj.mj_forward(m, d)
    mj.mj_step(m, d, nstep=round(5 / DT))
    assert d.qpos[2] > 0.7 and np.linalg.norm(d.qvel[:6]) < 0.015
    return d.qpos[:36].copy(), d.qvel[:35].copy()


def cases(n=128, seed=SEED):
    """Front tosses through a 110 mm wide, 128 mm tall practice window.

    Select speed, arrival time, lateral and vertical intercepts, lateral speed
    and release height. Use the inverse of linear-drag flight once, at launch.
    The controller never receives the chosen time or intercept.
    """
    rng = np.random.default_rng(seed)
    out = []
    for v, t, y, z, vy, h in rng.uniform(
        [8.5, 0.63, -0.065, 0.809, -0.8, 1.12], [15.5, 0.93, 0.045, 0.937, 0.8, 1.88], (n, 6)
    ):
        u = -math.expm1(-DRAG * t) / DRAG
        out.append(
            dict(
                x=float(0.15 + v * u),
                y=float(y - vy * u),
                z=float(h),
                v=float(v),
                vy=float(vy),
                vz=float((z - h + 9.81 * (t - u) / DRAG) / u),
            )
        )
    return out


def reset(m, case):
    d = mj.MjData(m)
    d.qpos[:36], d.qvel[:35] = ready(m)
    d.ctrl[:] = HOME
    d.qpos[36:39] = case["x"], case["y"], case["z"]
    d.qvel[35:38] = -case["v"], case["vy"], case["vz"]
    mj.mj_forward(m, d)
    return d


def run(model, case, record=False, passive=False, policy=f):
    """Score a single fair drive and follow the free base through recovery."""
    m = model
    d = reset(m, case)
    launch = tuple(map(float, (*d.qpos[36:39], -d.qvel[35], *d.qvel[36:38])))
    bat = m.body("sports_bat").id
    barrel = m.geom("bat_barrel").id
    ball = m.geom("sports_ball").id
    floor = m.geom("floor").id
    pads = _pads(m)
    soles = [m.body(s + "_ankle_roll_link").id for s in SIDES]
    wrists = [m.body(s + "_wrist_yaw_link").id for s in SIDES]
    palms, grips = [[m.site(prefix + s).id for s in "LR"] for prefix in ("palm", "grip")]
    center = m.site("sweet").id
    contact_type = np.full((m.ngeom, m.ngeom), 2, dtype=np.uint8)
    contact_type[floor, pads] = contact_type[pads, floor] = 0
    contact_type[ball, :] = contact_type[:, ball] = 1
    steps = round(DURATION / DT)
    q = np.empty((steps + 1, m.nq))
    q[0] = d.qpos
    feet = np.empty((steps, 8, 2))
    ankle = np.empty((steps, 2, 2))
    offset = np.empty((steps, 2, 3))
    direction = np.empty((steps, 3, 3))
    sweet = np.empty((steps, 3))
    rate = np.empty((steps, 29))
    force = np.empty_like(rate)
    closing = np.empty((steps, 6))
    hit = release = spot = pitch = point = velocity = landing = land_time = None
    compression = 0.0
    hit_step = None
    fault = self_hit = prev_contact = False
    episodes = 0
    min_pads = 8
    lo, hi = m.actuator_ctrlrange.T
    for tick in range(steps):
        if not passive and tick % CONTROL_STEPS == 0:
            a = HOME.copy()
            policy(tick * DT, a, *launch, float(d.qvel[1]))
            if not ((lo <= a) & (a <= hi)).all():
                raise ValueError("Servo target outside the G1 control range")
            d.ctrl[:] = a
        mj.mj_step(m, d)
        now = (tick + 1) * DT
        q[tick + 1] = d.qpos
        rate[tick] = d.qvel[6:35]
        force[tick] = d.actuator_force
        closing[tick] = d.qvel[:6]
        feet[tick] = d.geom_xpos[pads, :2]
        ankle[tick] = d.xpos[soles, :2]
        sweet[tick] = d.site_xpos[center]
        offset[tick] = d.site_xpos[palms] - d.site_xpos[grips]
        direction[tick, 0] = d.xmat[bat, 2::3]
        for j, wrist in enumerate(wrists):
            direction[tick, j + 1] = d.xmat[wrist].reshape(3, 3) @ AXES[j]
        pairs = d.contact.geom
        kind = contact_type[pairs[:, 0], pairs[:, 1]]
        n_support = len(kind)
        touching = False
        if kind.any():
            for k in np.flatnonzero(kind):
                n_support -= 1
                c = d.contact[int(k)]
                if c.dist > 0:
                    continue
                if kind[k] == 2:
                    self_hit = True
                    continue
                if landing is not None:
                    continue
                other = int(c.geom1 + c.geom2 - ball)
                if other == floor:
                    landing = d.geom_xpos[ball, :2].tolist()
                    land_time = float(now)
                elif other == barrel:
                    if hit is None:
                        hit_step = tick
                        hit = float(now)
                        point = c.pos.tolist()
                        pitch = d.geom_xpos[ball].tolist()
                        spot = float((c.pos - d.xpos[bat]) @ direction[tick, 0])
                    compression = max(compression, -float(c.dist))
                    touching = True
                    release = float(now)
                    velocity = d.qvel[35:38].tolist()
                else:
                    fault = True
        min_pads = min(min_pads, n_support)
        if touching and not prev_contact:
            episodes += 1
        prev_contact = touching

    tip_speeds = np.linalg.norm(np.diff(sweet, axis=0), axis=1) / DT
    bat_speed = None if not hit_step else float(tip_speeds[hit_step - 1])
    tilt = 2 * np.arcsin(np.minimum(1.0, np.linalg.norm(q[:, 4:6], axis=1)))
    max_tilt, end_tilt = float(tilt.max()), float(tilt[-1])
    min_height = float(q[:, 2].min())
    pad_drift = float(np.linalg.norm(feet - feet[0], axis=2).max())
    ankle_drift = float(np.linalg.norm(ankle - ankle[0], axis=2).max())
    gaps = np.linalg.norm(offset, axis=2).max(axis=0)
    axis_gap = np.linalg.norm(direction[:, 1:] - direction[:, :1], axis=2).max()
    axis_error = float(2 * math.asin(min(1.0, axis_gap / 2)))
    end_speed = float(np.linalg.norm(closing[-1]))
    peak_speed = float(abs(rate).max())
    peak_force = float((abs(force) / m.actuator_forcerange[:, 1]).max())
    valid = bool(
        not d.warning.number.any()
        and np.isfinite(q).all()
        and abs(d.time - DURATION) < 1e-6
        and peak_force <= 1 + 1e-8
    )
    recovered = bool(
        valid
        and min_pads
        and n_support >= 6
        and pad_drift < 0.045
        and min_height > 0.66
        and max_tilt < 0.18
        and end_tilt < 0.09
        and q[-1, 2] > 0.71
        and end_speed < 0.08
    )
    held = bool(gaps.max() < 0.0025 and axis_error < 0.12)
    fair = bool(
        not fault
        and episodes == 1
        and landing is not None
        and hit <= release < land_time
        and 0.565 <= spot <= 0.748
        and velocity[0] > abs(velocity[1])
        and landing[0] > abs(landing[1])
    )
    driven = bool(fair and bat_speed > 4.0 and landing[0] >= 4.0)
    row = dict(
        passed=bool(driven and held and recovered and not self_hit),
        fair=fair,
        driven=driven,
        held=held,
        recovered=recovered,
        fault=fault,
        self_hit=self_hit,
        episodes=episodes,
        hit=hit,
        contact=hit,
        release=release,
        pitch=pitch,
        contact_point=point,
        along=spot,
        velocity=velocity,
        compression=compression,
        bat_speed=bat_speed,
        peak_bat_speed=float(tip_speeds.max()),
        landing=landing,
        land_time=land_time,
        peak=float(q[(hit_step or 0) :, 38].max()),
        grip_error=gaps.tolist(),
        grip_angle=axis_error,
        min_pads=int(min_pads),
        end_pads=int(n_support),
        max_pad_drift=pad_drift,
        max_ankle_drift=ankle_drift,
        min_height=min_height,
        max_tilt=max_tilt,
        end_tilt=end_tilt,
        end_speed=end_speed,
        peak_joint_speed=peak_speed,
        peak_force_fraction=peak_force,
    )
    return (row, q) if record else row
