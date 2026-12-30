"""Two-handed overhand G1 set shot at a 3.05 m hoop.

Only the hoop position changes in the original dribbling model. Gravity and
the stock servos settle the initial grip. Both the robot and the 0.62 kg
ball have free bases. The policy closes the palms on negative ticks before
applying the offset. It receives elapsed seconds, a fresh copy of
the initial joint targets, the measured initial ball x coordinate and the
current positions and velocities. It writes only the 29 actuator targets.
"""

import json
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np

from .policies.setshot import N, f

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "public/arena/g1-basketball-dribble.xml"
DURATION = 3.2
HOOP_X = 1.75
HEIGHT = 3.05
SEED = 38219043
AMOUNT = 0.002
SETTLE_STEPS = 425
RESET_WINDOW = 0.07

# Symmetric static grip. Starting joint angles and holding setpoints differ
# slightly because the hands need to exert pressure under gravity.
ARM = [
    -1.9820097747176497,
    -0.4739885673106632,
    0.23424996620514596,
    0.9220443648211696,
    -0.48817177975764364,
    -1.0687289366178219,
    -1.4322980230308189,
]
HOLD = [
    -1.993980483124346,
    -0.46848141924981074,
    0.24006689175228096,
    0.9192316940948431,
    -0.49210552959627535,
    -1.0687119759133221,
    -1.428237206799544,
]


def make():
    src = ET.parse(MODEL)
    src.find(".//body[@name='sports_hoop']").set("pos", f"{HOOP_X} 0 {HEIGHT}")
    return mj.MjModel.from_xml_string(ET.tostring(src.getroot(), encoding="unicode"))


def grip(m):
    """Start at rest, with no constraints between the hands and the ball."""
    d = mj.MjData(m)
    initial = json.loads((ROOT / "src/arena/humanoid/trained.json").read_text())["initial"]
    d.qpos[:] = initial["qpos"]
    d.ctrl[:] = initial["ctrl"]
    mirror = np.array([1, -1, -1, 1, -1, 1, -1])
    d.qpos[22:29], d.qpos[29:36] = ARM * mirror, ARM
    d.ctrl[15:22], d.ctrl[22:29] = HOLD * mirror, HOLD
    d.qpos[36:39] = [0.2006, 0, 1.435]
    mj.mj_forward(m, d)
    return d


@lru_cache(maxsize=4)
def ready(m):
    d = grip(m)
    mj.mj_step(m, d, nstep=SETTLE_STEPS)
    assert d.qpos[38] > 1.37 and np.linalg.norm(d.qvel[35:38]) < 0.02
    return d.qpos.copy(), d.qvel.copy(), d.ctrl.copy()


def cases(n=128, seed=SEED):
    offsets = np.random.default_rng(seed).uniform(-AMOUNT, AMOUNT, (n, 3))
    return [dict(dx=float(x), dy=float(y), dz=float(z)) for x, y, z in offsets]


@lru_cache(maxsize=4)
def geometry(m):
    """Keep the rubber hand separate from its parent wrist's metal mesh."""

    def arm(side):
        rubber = m.geom(f"{side}_rubber_hand_contact").id
        parts = ("wrist_yaw", "wrist_pitch", "wrist_roll", "elbow")
        links = [m.body(f"{side}_{part}_link").id for part in parts]
        return [rubber, *[int(m.body_geomadr[link]) for link in links]]

    left, right = arm("left"), arm("right")
    palms = {left[0]: 0, right[0]: 1}
    metal = tuple(left[1:4] + right[1:4])
    pairs = [(a, b) for a in left for b in right]
    pads = [m.geom(f"{side}_contact_{i}").id for side in ("left", "right") for i in range(4)]
    head = int(np.flatnonzero(m.geom_dataid == m.mesh("head_link").id)[0])
    return m.geom("sports_ball").id, m.geom("floor").id, head, palms, metal, pairs, pads


def preload(m, policy=f):
    """Close the palms under gravity before applying the same ±2 mm offset."""
    q, v, home = ready(m)
    d = mj.MjData(m)
    d.qpos[:], d.qvel[:] = q, v
    ball, floor, _, palms, _, _, pads = geometry(m)
    minimum = np.full(2, np.inf)
    wrench = np.zeros(6)
    for step in range(-N, 0):
        d.ctrl[:] = home
        policy(step * m.opt.timestep, d.ctrl, float(q[36]), d.qpos, d.qvel)
        assert np.all((m.actuator_ctrlrange[:, 0] <= d.ctrl) & (d.ctrl <= m.actuator_ctrlrange[:, 1]))
        if step == -N:
            mj.mj_forward(m, d)
        mj.mj_step(m, d)
        load = np.zeros(2)
        for ci, (a, b) in enumerate(d.contact.geom):
            if floor in (a, b):
                assert a + b - floor in pads
                continue
            assert ball in (a, b) and a + b - ball in palms
            mj.mj_contactForce(m, d, ci, wrench)
            load[palms[a + b - ball]] += wrench[0]
        minimum = np.minimum(minimum, load)
    assert minimum.min() > 1e-5
    return d.qpos.copy(), d.qvel.copy(), home, minimum


def run(model, case, record=False, passive=False, policy=f):
    """Simulate 500 Hz controls, scoring, contacts and the full recovery."""
    m = model
    ball, floor, head, palms, metal, pairs, pads = geometry(m)
    q0, v0, home, preload_minimum = preload(m, policy)
    d = mj.MjData(m)
    q, v = d.qpos, d.qvel
    q[:] = q0
    q[36:39] += [case["dx"], case["dy"], case["dz"]]
    v[:] = v0
    d.ctrl[:] = home
    measured_x = float(q[36])
    mj.mj_forward(m, d)

    dt = m.opt.timestep
    n = round(DURATION / dt)
    trace = np.empty((n + 1, m.nq))
    trace[0] = q
    initial_feet = d.geom_xpos[pads, :2].copy()
    touched = np.zeros((n, 2), dtype=bool)
    normal = np.zeros((n, 2))
    wrist = np.zeros(n, dtype=bool)
    wrench = np.zeros(6)
    wrist_force = np.zeros(n)
    clearance = 1.0
    head_clearance = housing_clearance = 0.2
    nonhand, self_touch = set(), set()
    cross = xy = miss = rim = board = None
    speed_at_release = spin = height_at_release = None
    running = drift = peak_joint = heel = air = 0.0
    both_grounded = True
    for i in range(n):
        t = i * dt
        if not passive:
            d.ctrl[:] = home
            policy(t, d.ctrl, measured_x, q, v)
        mj.mj_step(m, d)
        trace[i + 1] = q
        for ci, (a, b) in enumerate(d.contact.geom):
            if a == floor or b == floor:
                continue
            if a != ball and b != ball:
                names = tuple(m.geom(g).name or m.body(m.geom_bodyid[g]).name for g in (a, b))
                self_touch.add(names)
                continue
            other = int(a + b - ball)
            if other in palms:
                touched[i, palms[other]] = True
                mj.mj_contactForce(m, d, ci, wrench)
                normal[i, palms[other]] += wrench[0]
                speed_at_release = v[35:38].copy()
                spin = float(v[39])
                height_at_release = float(q[38])
            elif other in metal:
                wrist[i] = True
                mj.mj_contactForce(m, d, ci, wrench)
                wrist_force[i] += wrench[0]
            else:
                name = m.geom(other).name or m.body(m.geom_bodyid[other]).name
                if name.startswith("rim_"):
                    if rim is None:
                        rim = t
                elif name == "backboard":
                    if board is None:
                        board = t
                elif name != "hoop_post":
                    nonhand.add(name)

        # Interpolate only the measurement of the first descending crossing.
        if cross is None and trace[i, 38] > HEIGHT >= q[38]:
            prev = trace[i, 36:39]
            fraction = (HEIGHT - prev[2]) / (q[38] - prev[2])
            center = prev[:2] + fraction * (q[36:38] - prev[:2])
            cross = float(t + fraction * dt)
            xy = center.tolist()
            miss = float(np.linalg.norm(center - [HOOP_X, 0]))

        feet = d.geom_xpos[pads]
        drift = max(drift, np.linalg.norm(feet[:, :2] - initial_feet, axis=1).max())
        heel = max(heel, feet[:, 2].max() - 0.005)
        air = max(air, feet[:, 2].min() - 0.005)
        peak_joint = max(peak_joint, abs(v[6:35]).max())
        if i >= n - round(0.24 / dt):
            running = max(running, np.linalg.norm(v[:6]))
            both_grounded &= bool((feet[:, 2] < 0.005).all())

        head_gap = mj.mj_geomDistance(m, d, head, ball, head_clearance, None)
        head_clearance = min(head_clearance, head_gap)
        for housing in metal:
            gap = mj.mj_geomDistance(m, d, housing, ball, housing_clearance, None)
            housing_clearance = min(housing_clearance, gap)
        for a, b in pairs:
            # Bounding spheres prune pairs whose gap cannot set a new minimum.
            dy = abs(d.geom_xpos[a, 1] - d.geom_xpos[b, 1])
            if dy <= m.geom_rbound[a] + m.geom_rbound[b] + clearance:
                clearance = min(clearance, mj.mj_geomDistance(m, d, a, b, clearance, None))

    on = touched.any(axis=1)
    last = int(np.flatnonzero(on)[-1]) if on.any() else -1
    release = (last + 1) * dt if 0 <= last < n - 1 else None
    # Require a loaded palm from the first tick and both palms from 70 ms
    # through release. The crouch starts at 110 ms.
    support = normal[: last + 1].max(axis=1)
    minimum_support = float(support.min()) if support.size else 0.0
    reset = round(RESET_WINDOW / dt)
    rise = slice(reset, last + 1)
    unsupported = int((~on[rise]).sum())
    unilateral = int((~touched[rise].all(axis=1)).sum())
    minimum_load = float(normal[rise].min()) if normal[rise].size else 0.0
    # Subtract the 12 mm rim tube and 120 mm ball from the 225 mm rim radius.
    made = miss is not None and miss < 0.093
    clean = made and rim is None and board is None
    recovered = bool(
        trace[:, 2].min() > 0.63
        and np.linalg.norm(q[4:6]) < 0.04
        and q[2] > 0.75
        and both_grounded
        and running < 0.10
    )
    passed = bool(
        clean
        and recovered
        and not nonhand
        and not self_touch
        and clearance > 0.03
        and release is not None
        and height_at_release > 1.50
        and minimum_support > 1e-5
        and unilateral == 0
        and minimum_load > 0
        and not wrist.any()
    )
    row = dict(
        passed=passed,
        made=made,
        clean=clean,
        recovered=recovered,
        apex_m=float(trace[:, 38].max()),
        release_s=release,
        head_gap_m=float(head_clearance),
        wrist_gap_m=float(housing_clearance),
        release_height_m=height_at_release if release is not None else None,
        release_mps=speed_at_release.tolist() if release is not None else None,
        spin_y_rad_s=spin if release is not None else None,
        cross_s=cross,
        cross_xy_m=xy,
        miss_m=miss,
        rim_contact_s=rim,
        backboard_s=board,
        other_ball_contacts=sorted(nonhand),
        self_contacts=[list(x) for x in sorted(self_touch)],
        clearance_m=float(clearance),
        dual_palm_gap_ticks=unilateral,
        unsupported_ticks=unsupported,
        unilateral_ticks=unilateral,
        wrist_ticks=int(wrist.sum()),
        wrist_only_ticks=int((wrist & ~on).sum()),
        min_palm_force_N=minimum_load,
        max_palm_force_N=float(normal.max()),
        wrist_force_max_N=float(wrist_force.max()),
        wrist_impulse_Ns=float(wrist_force.sum() * dt),
        min_support_N=minimum_support,
        preload_min_N=preload_minimum.tolist(),
        zero_support_ticks=int((support <= 1e-5).sum()),
        reset_unilateral_ticks=int((~touched[:reset].all(axis=1)).sum()),
        reset_unsupported_ticks=int((~on[:reset]).sum()),
        max_drift_m=float(drift),
        max_foot_lift_m=float(heel),
        max_sole_gap_m=float(air),
        max_joint_speed=float(peak_joint),
        min_hip_m=float(trace[:, 2].min()),
        max_tilt_rad=float(2 * np.arcsin(np.linalg.norm(trace[:, 4:6], axis=1).max())),
        last_speed=float(running),
        all_pads_down=both_grounded,
    )
    return (row, trace) if record else row
