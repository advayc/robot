"""G1 ducks a 140 g foam ball using only the measured horizontal feed.

The controller sees elapsed seconds, a fresh copy of the standing joint
targets and the ball's initial x, closing speed, y and lateral velocity.
It predicts the arrival time, flexes both legs, and tilts the torso away
from the expected crossing point. The launch height and vertical speed
stay private to the simulator.
"""

import math
import xml.etree.ElementTree as ET

import mujoco as mj
import numpy as np

from .policies.dodgeball import f
from .soccer import ready, world

# Match the arena's effective drag coefficient and 7-inch foam ball.
K = 0.5 * 1.2 * 0.37 * math.pi * 0.0889**2 / 0.14
DURATION = 2.8


def make():
    src = world(foam=True)
    src.find(".//geom[@mesh='head_link']").set("name", "helmet")
    return mj.MjModel.from_xml_string(ET.tostring(src, encoding="unicode"))


def cases(n=128, seed=3154690):
    """Varied head-height feeds with 100+ ms before the first knee motion."""
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(n):
        v = rng.uniform(11, 17)
        x = rng.uniform(max(6.3, 0.58 * v), 10.0)
        y = rng.uniform(-0.08, 0.08)
        z = rng.uniform(1.13, 1.60)
        target = rng.uniform(1.16, 1.29)
        vy = v * (rng.uniform(-0.075, 0.075) - y) / x
        # Quadratic drag based on horizontal speed predicts the drop vs range.
        # Only used to set the initial feed. The flight uses full 3D drag.
        drop = 9.81 * (math.expm1(2 * K * x) - 2 * K * x) / (2 * K * v) ** 2
        vz = (target - z + drop) * v / x
        out.append(dict(x=x, y=y, z=z, v=v, vy=vy, vz=vz))
    return out


def run(model, case, record=False, passive=False, policy=f):
    """Simulate the flight, score all body contacts and check the final stance."""
    m = model
    d = mj.MjData(m)
    q, v0, home = ready(m)
    x, y, z, v, vy, vz = (case[k] for k in ("x", "y", "z", "v", "vy", "vz"))
    d.qpos[:36] = q
    d.qvel[:35] = v0
    d.qpos[36:39] = [x, y, z]
    d.qpos[39:] = [1, 0, 0, 0]
    d.qvel[35:38] = [-v, vy, vz]
    d.ctrl[:] = home
    mj.mj_forward(m, d)
    ball = m.geom("foam_ball").id
    floor = m.geom("floor").id
    head = m.geom("helmet").id
    body = m.body("sports_ball").id
    toe = [m.geom(f"{s}_contact_{j}").id for s in ("left", "right") for j in range(4)]
    pads = set(toe)
    dt = m.opt.timestep
    steps = round(DURATION / dt)
    if record:
        trace = np.empty((steps + 1, m.nq))
        trace[0] = d.qpos
    hit, floor_hit, cross, clearance, height = None, None, None, 10.0, None
    first = None
    min_height = 10.0
    max_pitch = 0.0
    flight = 0
    max_gap = 0.0
    low_time, low_head = 0, 10.0
    worst = 0.0
    initial_feet = d.geom_xpos[toe, :2]
    for step in range(steps):
        t = step * dt
        if not passive:
            d.ctrl[:] = home
            policy(t, d.ctrl, x, v, y, vy)
        velocity = d.qvel[35:38]
        d.xfrc_applied[body, :3] = (-0.14 * K * math.sqrt(velocity @ velocity)) * velocity
        prev = d.qpos[36]
        mj.mj_step(m, d)
        if record:
            trace[step + 1] = d.qpos
        if prev >= 0 > d.qpos[36] and cross is None:
            cross = float(t + dt * prev / (prev - d.qpos[36]))
            height = float(d.qpos[38])
        if d.geom_xpos[head, 2] < low_head:
            low_head, low_time = float(d.geom_xpos[head, 2]), float(t)
        min_height = min(min_height, d.qpos[2])
        max_pitch = max(max_pitch, abs(d.qpos[5]))
        if abs(prev) < 0.65:
            clearance = min(clearance, mj.mj_geomDistance(m, d, ball, head, 1.0, None))
        if step % 5 == 0:
            worst = max(worst, np.linalg.norm(d.geom_xpos[toe, :2] - initial_feet, axis=1).max())
        ids = d.contact.geom
        if np.any(ids == ball):
            for pair in ids[(ids == ball).any(axis=1)]:
                other = int(pair.sum() - ball)
                if other == floor:
                    if floor_hit is None:
                        floor_hit = float(t)
                elif hit is None:
                    hit = float(t)
                    first = m.geom(other).name or m.body(m.geom_bodyid[other]).name
        if not pads.intersection(ids.ravel()):
            flight += 1
            max_gap = max(max_gap, float(d.geom_xpos[toe, 2].min() - 0.005))
    feet = len(pads.intersection(d.contact.geom.ravel()))
    speed = float(np.linalg.norm(d.qvel[:6]))
    tilt = float(2 * math.asin(min(1, np.linalg.norm(d.qpos[4:6]))))
    valid = (
        np.isfinite(d.qpos).all()
        and not any(w.number for w in d.warning)
        and abs(d.time - DURATION) < 1e-5
    )
    recovered = bool(
        valid
        and d.qpos[2] > 0.74
        and tilt < 0.15
        and speed < 0.10
        and feet >= 6
        and min_height > 0.4
        and max_gap < 0.005
        and worst < 0.02
    )
    clean = hit is None and cross is not None and (floor_hit is None or floor_hit > cross)
    row = dict(
        passed=clean and recovered,
        recovered=recovered,
        contact=hit,
        part=first,
        cross=cross,
        height=height,
        grounded=floor_hit,
        clearance=float(clearance),
        low_head=low_head,
        low_time=low_time,
        min_height=float(min_height),
        peak_pitch=float(2 * math.asin(max_pitch)),
        pad_drift=float(worst),
        off_floor_time=float(flight * dt),
        max_pad_gap=max_gap,
        final_tilt=tilt,
        final_height=float(d.qpos[2]),
        final_speed=speed,
        pads=feet,
    )
    return (row, trace) if record else row
