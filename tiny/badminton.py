"""Free-base G1, 88 g fixed wrist racket and physical 5 g shuttle."""

import math
from functools import lru_cache
from pathlib import Path
from xml.etree import ElementTree as ET

import mujoco as mj
import numpy as np

from .policies.badminton import f

ARENA = Path(__file__).resolve().parents[1] / "public/arena"
HOME = np.array(
    [
        -0.3,
        0.17,
        0,
        0.58,
        -0.26,
        -0.17,
        -0.3,
        -0.17,
        0,
        0.58,
        -0.26,
        0.17,
        0,
        0,
        0.05,
        -0.55,
        0.38,
        0,
        0.4,
        0,
        0,
        0,
        -1,
        -0.4,
        0.3,
        0.5,
        -1.5,
        1,
        0,
    ]
)
# Fixed rotation vector (-.30,.48,-.20), in scalar-first quaternion order.
# Both the solver and the visual grip use this exact rigid transform.
GRIP = (0.9552872361707565, -0.14775762577088858, 0.23641220123342171, -0.09850508384725908)
NET = 1.524
RADIUS = 0.075
# Match the project's side-on rally model. Axial spin and end-over-end
# rotation meet different resistance from the skirt.
SPIN_DRAG = 2e-6
TRANSVERSE_DRAG = 1.25e-5


def make():
    # Keep the 29-motor free-base lab. Use the project's calibrated, finer-step
    # cork/strings contact pairs for both active and passive trials.
    root = ET.parse(ARENA / "g1-badminton.xml").getroot()
    root.find('.//body[@name="sports_racket"]').set("quat", " ".join(map(str, GRIP)))
    equipment = ET.parse(ARENA / "side-on-badminton/g1-side-on-badminton.xml")
    root.find("option").set("timestep", equipment.find("option").get("timestep"))
    pairs = ET.SubElement(root, "contact")
    for p in equipment.findall("contact/pair"):
        if p.get("geom1") == "racket_face":
            pairs.append(p)
    assert len(pairs) == 2
    return mj.MjModel.from_xml_string(ET.tostring(root, encoding="unicode"))


@lru_cache(maxsize=4)
def ready(m):
    """Start from a settled, free-base, two-footed ready stance."""
    d = mj.MjData(m)
    d.qpos[0] = -2.15
    d.qpos[7:36] = d.ctrl[:] = HOME
    d.qpos[36:39] = [5, 2, 4]
    mj.mj_forward(m, d)
    feet = [m.geom(f"{s}_contact_{i}").id for s in ("left", "right") for i in range(4)]
    d.qpos[2] += 0.0051 - d.geom_xpos[feet, 2].min()
    mj.mj_forward(m, d)
    mj.mj_step(m, d, nstep=round(4 / m.opt.timestep))
    assert d.qpos[2] > 0.75 and np.linalg.norm(d.qvel[:6]) < 0.01
    return d.qpos[:36].copy(), d.qvel[:35].copy()


def cases(n=128, seed=720000):
    """A practice feed at the same station with height and lateral scatter."""
    r = np.random.default_rng(seed)
    return [
        dict(v=float(v), y=float(y), z=float(2.09 + (180 / v - 8.2) / v + dz))
        for v, y, dz in r.uniform([7.8, -0.4, -0.1], [10.6, -0.2, 0.1], (n, 3))
    ]


def original_cases(n=128, seed=820000):
    """Second launch distribution retained from the earlier tuning experiments."""
    r = np.random.default_rng(seed)
    return [
        dict(v=float(v), y=float(y), z=float(3.4 - 0.18 * (v - 9) + dz))
        for v, y, dz in r.uniform([8.25, -0.4, -0.11], [9.65, -0.2, 0.11], (n, 3))
    ]


def reset(m, case):
    d = mj.MjData(m)
    d.qpos[:36], d.qvel[:35] = ready(m)
    v = case["v"]
    theta = math.atan2(v, 0.1)
    d.qpos[36:39] = [1.8 + 0.008 * math.sin(theta), case["y"], case["z"] + 0.008 * math.cos(theta)]
    d.qpos[39:43] = [math.cos(theta / 2), 0, math.sin(theta / 2), 0]
    d.qvel[35] = -v
    d.qvel[37] = -0.1
    d.ctrl[:] = HOME
    mj.mj_forward(m, d)
    return d


def drag(d, sid, basis):
    """Apply air resistance to a free shuttle in the current solver pose.

    The drag resultant acts 45 mm behind the center of mass. A second
    aerodynamic moment resists tumbling but leaves rotation about the shaft
    subject only to spin drag. The damping term removes rotational energy.
    """
    x, y, z = d.qvel[35:38]
    speed = math.sqrt(x * x + y * y + z * z)
    k = -0.001 * speed
    fx, fy, fz = x * k, y * k, z * k
    # A free joint stores angular velocity in its local frame. Use the
    # current quaternion, since xmat still describes the preceding step.
    mj.mju_quat2Mat(basis, d.qpos[39:43])
    nx, ny, nz = basis[2::3]
    wx, wy, wz = d.qvel[38:41]
    pitch = SPIN_DRAG + TRANSVERSE_DRAG * speed
    tx, ty, tz = basis.reshape(3, 3) @ np.array([-pitch * wx, -pitch * wy, -SPIN_DRAG * wz])
    d.xfrc_applied[sid] = [
        fx,
        fy,
        fz,
        0.045 * (ny * fz - nz * fy) + tx,
        0.045 * (nz * fx - nx * fz) + ty,
        0.045 * (nx * fy - ny * fx) + tz,
    ]


def flight_metrics(track, dt, hit, land):
    """Measure the cork axis against actual displacement until first ground contact."""
    if hit is None or land is None or land - hit < 0.25:
        return None
    start = round(hit / dt)
    # The skirt points along local +Z, the nose along -Z. Exclude the
    # first ground contact and the five milliseconds of string compression.
    section = track[start : round(land / dt) - 1]
    w, x, y, z = section[:-1, 3:].T
    nose = np.column_stack((-2 * (x * z + w * y), -2 * (y * z - w * x), 2 * (x * x + y * y) - 1))
    displacement = np.diff(section[:, :3], axis=0)
    cosine = (nose * displacement).sum(axis=1) / np.linalg.norm(displacement, axis=1)
    angle = np.degrees(np.arccos(np.clip(cosine, -1.0, 1.0)))
    time = np.arange(len(angle)) * dt
    forward = np.flatnonzero((time >= 0.005) & (angle < 90))
    last = np.flatnonzero(angle > 10)
    reversals = (angle[:-1] < 90) & (angle[1:] >= 90) & (time[:-1] >= 0.005)
    return dict(
        first_nose_forward_s=float(time[forward[0]]) if forward.size else None,
        settled_within_10deg_s=float((last[-1] + 1) * dt) if last.size else 0.0,
        extra_flips=int(reversals.sum()),
        max_deviation_after_200ms_deg=float(angle[time >= 0.2].max()),
    )


def run(model, case, record=False, passive=False, policy=f, until=4.6, trace=False):
    m = model
    d = reset(m, case)
    sid = m.body("sports_shuttle").id
    face = m.geom("racket_face").id
    cork = m.geom("shuttle_cork").id
    floor = m.geom("floor").id
    racket = m.site("racket_center").id
    tip = m.site("racket_normal_tip").id
    shuttle = {cork, m.geom("shuttle_skirt").id}
    net = {m.geom(n).id for n in ["net", "net_post_left", "net_post_right"]}
    pads = {m.geom(f"{s}_contact_{i}").id for s in ["left", "right"] for i in range(4)}
    dt = m.opt.timestep
    steps = round(until / dt)
    q = np.empty((steps + 1, m.nq)) if record else None
    track = q[:, 36:43] if record else np.empty((steps + 1, 7))
    track[0] = d.qpos[36:43]
    basis = np.empty(9)
    if record:
        q[0] = d.qpos
    prev = d.qpos[36:39].copy()
    last_center = d.site_xpos[racket].copy()
    hit = cross = clearance = landing = land_time = first = speed = entry = None
    peak = 0.0
    max_tilt = 0.0
    min_z = 1.0
    net_hit = False
    hits = 0
    other = False
    last_hit = -1.0
    out_speed = 0.0
    impact_dx = None
    soles = [m.body(side + "_ankle_roll_link").id for side in ("left", "right")]
    stand = d.xpos[soles, :2].copy()
    foot_drift = act_excess = peak_rate = 0.0
    robot_contact = set()
    pads_min = 8
    for i in range(steps):
        if not passive and i % 4 == 0:
            a = HOME.copy()
            policy(i * dt, a, case["v"], case["y"], case["z"], d.qpos, d.qvel)
            d.ctrl[:] = a
            act_excess = max(
                act_excess,
                float((a - m.actuator_ctrlrange[:, 1]).max()),
                float((m.actuator_ctrlrange[:, 0] - a).max()),
            )
        drag(d, sid, basis)
        mj.mj_step(m, d)
        if record:
            q[i + 1] = d.qpos
        elif land_time is None:
            track[i + 1] = d.qpos[36:43]
        pos = d.qpos[36:39]
        now = (i + 1) * dt
        center = d.site_xpos[racket]
        # Check every contact at every physics tick, including the follow-through.
        nfoot = 0
        for a, b in d.contact.geom:
            if (a == floor and b in pads) or (b == floor and a in pads):
                nfoot += 1
            elif a != floor and b != floor and a not in shuttle and b not in shuttle:
                robot_contact.add(tuple(m.body(m.geom_bodyid[g]).name for g in (a, b)))
        pads_min = min(pads_min, nfoot)
        if i % 4 == 0:
            foot_drift = max(foot_drift, float(np.linalg.norm(stand - d.xpos[soles, :2], axis=1).max()))
            peak_rate = max(peak_rate, float(np.abs(d.qvel[6:35]).max()))
            min_z = min(min_z, float(d.qpos[2]))
            max_tilt = max(max_tilt, 2 * math.acos(min(1, abs(float(d.qpos[3])))))
        if prev[0] * pos[0] <= 0 and prev[0] != pos[0]:
            z = prev[2] - prev[0] * (pos[2] - prev[2]) / (pos[0] - prev[0])
            if prev[0] > 0 and entry is None:
                entry = now
            elif prev[0] < 0 and hit is not None and cross is None:
                cross = now
                clearance = float(z - NET - RADIUS)
        if land_time is None and d.ncon and np.any(d.contact.geom >= min(shuttle)):
            for ct in d.contact:
                if ct.dist > 0:
                    continue
                a, b = map(int, ct.geom)
                if b in shuttle:
                    a, b = b, a
                if a not in shuttle:
                    continue
                if first is None:
                    first = [m.geom(a).name, m.geom(b).name]
                if b in net:
                    net_hit = True
                if b == floor:
                    if landing is None:
                        landing = pos[:2].tolist()
                        land_time = now
                elif b == face:
                    if hit is None:
                        hit = now
                        impact_dx = float(np.linalg.norm(center - ct.pos))
                        speed = float(np.linalg.norm(center - last_center) / dt)
                    if now - last_hit > 0.007:
                        hits += 1
                    last_hit = now
                else:
                    other = True
                if trace and b != floor:
                    print(
                        round(now, 4),
                        m.geom(a).name,
                        m.geom(b).name,
                        "pos",
                        pos.round(3),
                        "v",
                        d.qvel[35:38].round(2),
                        "ra",
                        center.round(3),
                        "normal",
                        ((d.site_xpos[tip] - center) * 20).round(3),
                        "vel",
                        ((center - last_center) / dt).round(3),
                    )
        if hit and not landing:
            out_speed = max(out_speed, float(d.qvel[35]))
            peak = max(peak, float(pos[2]))
        prev[:] = pos
        last_center[:] = center
    feet = set()
    for ct in d.contact:
        if floor in ct.geom and ct.dist <= 0:
            feet.update(set(ct.geom) & pads)
    tilt = 2 * math.acos(min(1, abs(float(d.qpos[3]))))
    speed_end = float(np.linalg.norm(d.qvel[:6]))
    valid = bool(
        np.isfinite(d.qpos).all() and abs(d.time - until) < dt and not any(w.number for w in d.warning)
    )
    recovered = bool(
        valid
        and d.qpos[2] >= 0.72
        and tilt < 0.16
        and speed_end < 0.15
        and len(feet) >= 6
        and min_z > 0.61
    )
    success = bool(
        entry
        and hit
        and entry < hit
        and first == ["shuttle_cork", "racket_face"]
        and hits == 1
        and speed > 0.3
        and not other
        and not net_hit
        and cross
        and clearance > 0
        and landing
        and cross < land_time
        and 0.02 <= landing[0] <= 6.7 - RADIUS
        and abs(landing[1]) <= 2.59 - RADIUS
    )
    flight = flight_metrics(track, dt, hit, land_time)
    stable = bool(
        flight
        and flight["first_nose_forward_s"] is not None
        and flight["extra_flips"] == 0
        and flight["settled_within_10deg_s"] <= 0.25
    )
    row = dict(
        passed=success and recovered and not robot_contact and act_excess < 1e-7 and stable,
        flight=flight,
        stable_flight=stable,
        self_contact=sorted(map(list, robot_contact)),
        min_pads=pads_min,
        foot_drift=foot_drift,
        limit_excess=act_excess,
        peak_rate=peak_rate,
        returned=success,
        recovered=recovered,
        contact=hit,
        first=first,
        impacts=hits,
        peak=peak,
        entry=entry,
        cross=cross,
        clearance=clearance,
        landing=landing,
        land_time=land_time,
        center_error=impact_dx,
        racket_speed=speed,
        outbound=out_speed,
        off_face=other,
        net_hit=net_hit,
        min_height=min_z,
        max_tilt=max_tilt,
        final_tilt=tilt,
        final_speed=speed_end,
        pads=len(feet),
    )
    return (row, q) if record else row
