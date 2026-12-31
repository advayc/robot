"""Finger-curl trials from the sequential two-arm pose."""

import json
import runpy
from pathlib import Path

import mujoco as mj
import numpy as np

from scripts.volleyball_research.measurements import DT, TapTrace, reset_drop

PALM_OFFSETS = ((.04, 0.), (.06, 0.), (.04, -.025), (.04, .025))
MOTIONS = (
    (0, .08, .15, 0., 0.), (.5, .08, .15, 0., 0.), (1., .08, .15, 0., 0.),
    (.5, .08, .15, -.4, -.3), (.5, .05, .1, -.7, -.5), (1., .05, .1, -.7, -.5), (0, .05, .1, -.7, -.5),
)


def prepare(*, oriented):
    s = runpy.run_path(str(Path(__file__).with_name("dex_pose_sequential.py")))
    if oriented:
        ready, d, c = s["prepare"](-.6, .18, 0, .3, wrist=.5, wristroll=.8, cap=2)
        origin = ready["palms"][1]
    else:
        ready, d, c = s["prepare"](-.3, .35, 0, .3, cap=2)
        origin = ready["tips"][1][1]
    print("PREP", json.dumps(ready), flush=True)
    return s, ready, d, c, np.asarray(origin)


def run(m, pose, context, motion, *, cap=3.5, fade_start=.65, fade_duration=.85):
    s, ready, d0, c0, origin = pose
    curl, start, dur, sp, el = motion
    d, bq, bv, initial = reset_drop(m, d0, origin, context)
    c = s["SplitActor"](m, s["t"], s["fingers"])
    c.prior = c0.prior.copy()
    c.phase = c0.phase
    trace = TapTrace(bq, bv)
    trace.max_vz = trace.apex = -9  # The curl logs use integer sentinels when there was no release.
    stats = dict(minHeightM=2., peakTiltRad=0., peakForceFraction=0.)
    finger_q = [m.joint(name).qposadr[0] for name in s["fingers"]]
    start_q = d.qpos[finger_q].copy()
    target, smooth = np.asarray(ready["target"]), s["smooth"]
    finger_motion = 0.

    for k in range(600):
        time = k * DT
        if k % 4 == 0:
            tr = smooth((time - start) / dur)
            aim = target.copy()
            aim[1, 0] += sp * tr
            aim[1, 3] += el * tr
            gain = 1 - smooth((time - fade_start) / fade_duration)
            finger_curl = curl * tr * (1 - smooth((time - .5) / .4))
            s["drive"](c, d, aim, cap=cap, gain=gain, curl=finger_curl)
        mj.mj_step(m, d)
        step = k + 1
        finger_motion = max(finger_motion, max(abs(d.qpos[finger_q] - start_q)))
        trace.measure(m, d, step, s["ball"], support_margin=True, fit_flights=False)
        ok = s["update_envelope"](m, d, stats)
        if not ok:
            break
    drift = float(np.linalg.norm(d.qpos[:2] - d0.qpos[:2]))
    recovered = bool(ok and d.qpos[2] > .73 and np.linalg.norm(d.qvel[:3]) < .15 and drift < .2)
    return dict(
        context=list(context), motion=list(motion), initialOverlap=initial, contacts=trace.first,
        episodes=trace.episodes, firstRelease=trace.first_release, maxVz=trace.max_vz, apex=trace.apex,
        fingerMotionRad=float(finger_motion), recovered=recovered, rootDrift=drift,
        supportFraction=trace.support / step, valid=ok, **stats,
    )


def sweep(trial, offsets, motions=MOTIONS):
    for dx, dy in offsets:
        for motion in motions:
            print(json.dumps(trial(dx, dy, .25, -.3, *motion)), flush=True)
