"""Shared 5 ms rollout for the prepared two-robot pass experiments."""

import itertools
import json
import os
from pathlib import Path

import mujoco as mj
import numpy as np

from scripts.volleyball_research.measurements import DT, BallTrace, hand_side, reset_drop
from training.volleyball_residual.standing_volley import smooth
from training.volleyball_residual.teacher import Teacher
from training.volleyball_residual.teammate import PairActor, envelope, make_pair, prepare, stats0


def load_teacher():
    # Each runpy entry point needs its own policy, including repeated runs in one process.
    path = Path(os.environ.get("ROBOT_G1_POLICY_DIR", "public/policies/unitree-g1"))
    return path, Teacher(path)


def _rotation(d, actor):
    mat = np.zeros(9)
    mj.mju_quat2Mat(mat, d.qpos[actor.rq + 3 : actor.rq + 7])
    return mat.reshape(3, 3)


def _start(m, teacher, fingers, prep, context, facing):
    _, original, previous, _, _ = prep
    actors = [PairActor(m, teacher, fingers, prefix) for prefix in ("", "B_")]
    for actor, old in zip(actors, previous):
        actor.prior = old.prior.copy()
        actor.phase = old.phase
    roots = np.array([original.qpos[c.rq : c.rq + 3] for c in actors])
    yaws = [None, None]
    if facing:
        for i, actor in enumerate(actors):
            rot = _rotation(original, actor)
            yaws[i] = float(np.arctan2(rot[1, 0], rot[0, 0]))

    origin = original.geom_xpos[m.geom("right_articulated_palm").id]
    d, bq, bv, initial = reset_drop(m, original, origin, context)
    return d, actors, roots, yaws, BallTrace(bq, bv), initial


def _arrival(m, d, ball, vz):
    """Estimate A's first contact from the actual hand meshes under the ball."""
    measured = ball - d.geom_xpos[m.geom("right_articulated_palm").id]
    height = -np.inf
    for gi in range(m.ngeom):
        name = m.geom(gi).name
        if not (name.startswith("right_hand_") or name == "right_articulated_palm"):
            continue
        if m.geom_type[gi] != mj.mjtGeom.mjGEOM_MESH:
            continue
        mesh = int(m.geom_dataid[gi])
        start = m.mesh_vertadr[mesh]
        verts = m.mesh_vert[start : start + m.mesh_vertnum[mesh]]
        world = verts @ d.geom_xmat[gi].reshape(3, 3).T + d.geom_xpos[gi]
        r2 = np.sum((world[:, :2] - ball[:2]) ** 2, axis=1)
        mask = r2 <= .105**2
        if mask.any():
            height = max(height, float(np.max(world[mask, 2] + np.sqrt(.105**2 - r2[mask]))))
    gap = max(0., float(ball[2] - height if np.isfinite(height) else measured[2] - .126))
    return measured, (vz + np.sqrt(max(0., vz * vz + 2 * 9.81 * gap))) / 9.81


def _palm_jacobians(m, d, hand):
    jp, jr = np.zeros((3, m.nv)), np.zeros((3, m.nv))
    mj.mj_jacGeom(m, d, jp, jr, m.geom(hand + "_articulated_palm").id)
    return jp, jr


def _palm_delta(m, d, hand, joints, shift, gain):
    jp, jr = _palm_jacobians(m, d, hand)
    jac = np.concatenate([jp[:, joints], .18 * jr[:, joints]], axis=0)
    goal = np.concatenate([gain * np.asarray(shift), np.zeros(3)])
    return np.clip(jac.T @ np.linalg.solve(jac @ jac.T + .0015 * np.eye(6), goal), -.20, .20)


def _impulse(m, d, actors, hand, joints, incoming, gain, horizontal):
    """Aim the receiving palm along the impulse into the corridor perpendicular to the pair."""
    a, b = actors
    sep = d.qpos[b.rq : b.rq + 2] - d.qpos[a.rq : a.rq + 2]
    corridor = np.array([-sep[1], sep[0]])
    corridor *= 1 if corridor[1] >= 0 else -1
    corridor /= max(np.linalg.norm(corridor), 1e-6)
    goal = np.array([*(horizontal * corridor), 1.5]) - incoming
    goal /= max(np.linalg.norm(goal), 1e-6)
    wrist = m.body(hand + "_wrist_yaw_link").id
    normal = d.xmat[wrist].reshape(3, 3)[:, 1].copy()
    normal *= 1 if normal[2] >= 0 else -1
    _, jr = _palm_jacobians(m, d, hand)
    jac = jr[:, joints[4:7]]
    delta = jac.T @ np.linalg.solve(jac @ jac.T + .03 * np.eye(3), gain * np.cross(normal, goal))
    return np.clip(delta, -.20, .20)


def _avoid_ball(xy, pos, vel, gain):
    disc = vel[2] ** 2 + 2 * 9.81 * max(0., pos[2] - .105)
    flight = max(0., (vel[2] + np.sqrt(max(0., disc))) / 9.81)
    closest = np.dot(xy - pos[:2], vel[:2]) / max(np.dot(vel[:2], vel[:2]), 1e-8)
    along = float(np.clip(closest, 0., min(.5, flight)))
    away = xy - (pos[:2] + vel[:2] * along)
    distance = float(np.linalg.norm(away))
    return gain * max(0., (.40 - distance) / .40) * away / max(distance, 1e-6)


def _recover(d, actor, other, root, yaw0, avoid, ball_avoid, trace):
    xy = d.qpos[actor.rq : actor.rq + 2]
    err = root[:2] - xy
    world = 1.2 * err - .2 * d.qvel[actor.rv : actor.rv + 2]
    if avoid is None:
        world = np.clip(world, -.25, .25)
    else:
        sep = xy - d.qpos[other.rq : other.rq + 2]
        distance = float(np.linalg.norm(sep))
        away = sep / max(distance, 1e-6)
        world += avoid * max(0., min(1., (.68 - distance) / .2)) * away
        if ball_avoid and "floor" not in trace.first:
            bq, bv = trace.bq, trace.bv
            world += _avoid_ball(xy, d.qpos[bq : bq + 3], d.qvel[bv : bv + 3], ball_avoid)
        world = np.clip(world, -.35, .35)
    rot = _rotation(d, actor)
    local = rot.T @ np.array([*world, 0.])
    yaw = np.arctan2(rot[1, 0], rot[0, 0])
    if yaw0 is not None:
        yaw = float(np.arctan2(np.sin(yaw - yaw0), np.cos(yaw - yaw0)))
    cmd = np.array([local[0], local[1], np.clip(-.7 * yaw, -.2, .2)], np.float32)
    if np.linalg.norm(err) < .04 and abs(yaw) < .08:
        cmd.fill(0.)
    return cmd


def _outcome(d, actors, roots, trace, initial, releases, ok, stats):
    drift = [float(np.linalg.norm(d.qpos[c.rq : c.rq + 2] - root[:2])) for c, root in zip(actors, roots)]
    recovered = bool(ok and max(drift) < .2 and all(
        d.qpos[c.rq + 2] > .73 and np.linalg.norm(d.qvel[c.rv : c.rv + 3]) < .15 for c in actors
    ))
    first, episodes, flights = trace.first, trace.episodes, trace.flights
    floor = first.get("floor")
    clean = bool(
        len(episodes) >= 2 and episodes[0]["side"] == 0 and episodes[1]["side"] == 1
        and len(flights) >= 2 and floor
        and flights[0]["first"] == episodes[0]["last"] + 1
        and flights[0]["last"] == episodes[1]["first"] - 1
        and flights[0]["last"] - flights[0]["first"] >= 10
        and flights[1]["first"] == episodes[1]["last"] + 1
        and flights[1]["last"] - flights[1]["first"] >= 10
        and flights[0]["vzStart"] > .7 and flights[1]["vzStart"] > .5
        and all(abs(x["accel"] + 9.81) < .02 for x in flights[:2])
        and all(hand_side(n) is not None or n == "floor" or st > floor for n, st in first.items())
        and recovered and not initial and not trace.contact_fault
    )
    return dict(
        initialOverlap=initial, firstContacts=first, episodes=episodes, flights=flights,
        releaseA=releases[0], releaseB=releases[1], contactFault=trace.contact_fault,
        recovered=recovered, rootDrift=drift, cleanTeammatePass=clean, valid=ok, **stats,
    )


def _record_release(m, d, step, touch, trace, hands, releases):
    """Record each actor's first free tick, even if it later touches the ball again."""
    side = trace.record(step, d, touch, paired=True)
    if side is not None and hands:
        wrist = m.body(hands[side] + "_wrist_yaw_link").id
        palm = m.geom(hands[side] + "_articulated_palm").id
        trace.episodes[-1]["palmNormal"] = d.xmat[wrist].reshape(3, 3)[:, 1].tolist()
        trace.episodes[-1]["palmCenter"] = d.geom_xpos[palm].tolist()
    if touch or not trace.episodes or "floor" in trace.first:
        return None
    side = trace.episodes[-1]["side"]
    if releases[side] is not None:
        return None
    pos, vel = d.qpos[trace.bq : trace.bq + 3], d.qvel[trace.bv : trace.bv + 3]
    releases[side] = dict(step=step, vel=vel.tolist(), pos=pos.tolist())
    return side


def _receiver_state(d, actor, trace, step, aim):
    """Snapshot the free ball and B's physical state at A's observed release."""
    bq, bv = trace.bq, trace.bv
    rq, rv = actor.rq, actor.rv
    return dict(
        sourceReleaseStep=step, sourceFirstContact=trace.episodes[0], sourceAContacts=trace.first,
        ballQpos=d.qpos[bq : bq + 7].tolist(), ballQvel=d.qvel[bv : bv + 6].tolist(),
        receiverQpos=d.qpos[rq : rq + 50].tolist(), receiverQvel=d.qvel[rv : rv + 49].tolist(),
        receiverCtrl=d.ctrl[43:86].tolist(), receiverPrior=actor.prior.tolist(),
        receiverPhase=actor.phase, receiverTarget=aim.tolist(),
    )


def _receiver_delta(m, d, hand, joints, intercept, gain):
    shift = [intercept[0] - .465, intercept[1] + .342, 0.]
    return _palm_delta(m, d, hand, joints, shift, gain)


def run_pass(teacher, m, fingers, prep, context, second, fade, early=None, avoid=None, *,
             facing=False, alignment=None, impulse=None, withdrawal=None, capture=None):
    """Run one pass. Each driver supplies just its own controller parameters and result fields."""
    report, _, _, idx, target = prep
    d, actors, roots, yaws, trace, initial = _start(m, teacher, fingers, prep, context, facing)
    # These MuJoCo views track the ball through every integration step.
    pos, vel = d.qpos[trace.bq : trace.bq + 3], d.qvel[trace.bv : trace.bv + 3]
    motion_b = np.array(second[:4])
    delay, duration = second[4:]
    a_delay, b_fade, ball_avoid = withdrawal or (.08, fade, 0.)
    capture_only, predictor, anticipate_gain = capture or (False, None, 0.)
    result = dict(context=list(context), second=list(second))
    if early is not None:
        result.update(fade=fade, early=early, avoid=avoid)

    hands = None
    start_a, shifted_delay = .06, 0.
    # Zero gains still record adaptive measurements. The fixed passes omit them.
    if alignment is not None:
        align_a, align_b, timing_b, wrist_yaw_b = alignment
        hands = ("right", "B_" + (report.get("sideB", "left") if facing else "left"))
        joints = [c.v[arm] for c, arm in zip(actors, idx)]
        vz = float(vel[2])
        measured, arrival = _arrival(m, d, pos, vz)
        start_a = float(np.clip(.06 + (arrival - .16) * (1 if align_a else 0), .01, .12))
        da = _palm_delta(m, d, hands[0], joints[0], [measured[0] - .03, measured[1], 0.], align_a)
        db, predicted = np.zeros(7), None
        result.update(alignA=align_a, alignB=align_b, timingB=timing_b, wristYawB=wrist_yaw_b)
        if impulse:
            result.update(impulseGain=impulse[0], targetHorizontalMps=impulse[1])
        if withdrawal:
            result.update(aDelay=a_delay, bFade=b_fade, ballAvoid=ball_avoid)
        if capture:
            initial_palm = d.geom_xpos[m.geom(hands[1] + "_articulated_palm").id].copy()
            pre_pred, pre_db = None, np.zeros(7)
            if predictor is not None:
                observed = np.array([*measured, vz])
                scaled = (observed - np.asarray(predictor["mean"])) / np.asarray(predictor["scale"])
                pre_pred = np.r_[1., scaled] @ np.asarray(predictor["coefficients"])
                pre_db = _receiver_delta(m, d, hands[1], joints[1], pre_pred, anticipate_gain)

    releases = [None, None]
    stats = stats0()
    for k in range(1200):
        time = k * DT
        if k % 4 == 0:
            a_rel, b_rel = releases
            aim_a, aim_b = target[0].copy(), target[1].copy()
            aim_a[[0, 3, 5, 4]] += np.array([-.4, -.6, -.25, .2]) * smooth((time - start_a) / .12)
            if alignment is not None:
                aim_a += da * smooth(time / max(.04, arrival * .65))
            if a_rel is None and anticipate_gain:
                aim_b += pre_db * smooth(time / .12)
            if a_rel is not None:
                after = time - a_rel["step"] * DT
                aim_b[[0, 3, 5, 4]] += motion_b * smooth((after - delay - shifted_delay) / duration)
                if alignment is not None:
                    aim_b += db * smooth(after / .12)
                    aim_b[6] += wrist_yaw_b * smooth(after / .12)
                if impulse and impulse[0] and b_rel is None and vel[2] < .2:
                    delta = _impulse(m, d, actors, hands[1], joints[1], vel, *impulse)
                    aim_b[4:7] += delta * smooth((after - .08) / .08)

            fade_a_start = a_rel["step"] * DT + a_delay if a_rel else .35
            fade_b_start = b_rel["step"] * DT if b_rel else .8
            controls = ((aim_a, fade_a_start, fade), (aim_b, fade_b_start, b_fade))
            for i, (aim, begin, length) in enumerate(controls):
                rel = releases[i]
                cmd = np.zeros(3, np.float32)
                after_release = early is not None and rel and time > rel["step"] * DT + early
                if after_release or time > begin + length + .10:
                    cmd = _recover(d, actors[i], actors[1 - i], roots[i], yaws[i], avoid,
                                   ball_avoid if rel else 0., trace)
                actors[i].controls(d, cmd, aim, idx[i], 1 - smooth((time - begin) / length))

        mj.mj_step(m, d)
        step = k + 1
        ok, touch = envelope(m, d, actors, stats)
        released = _record_release(m, d, step, touch, trace, hands, releases)
        if released == 0 and alignment is not None:
            disc = vel[2] ** 2 - 2 * 9.81 * (1.205 - pos[2])
            flight = (vel[2] + np.sqrt(max(0., disc))) / 9.81
            predicted = pos[:2] + vel[:2] * flight
            db = _receiver_delta(m, d, hands[1], joints[1], predicted, align_b)
            shifted_delay = float(np.clip(timing_b * (flight - .276), -.06, .08))
            if capture_only:
                healthy = ok and not stats["robotCollision"] and not initial
                return dict(
                    context=list(context), **_receiver_state(d, actors[1], trace, step, aim_b),
                    observedAlignmentM=measured.tolist(), observedVerticalMps=vz,
                    arrivalEstimateS=float(arrival),
                    prePredictedInterceptM=None if pre_pred is None else pre_pred.tolist(),
                    preAlignmentGain=anticipate_gain, preAlignmentRad=(aim_b - target[1]).tolist(),
                    receiverInitialPalmCenter=initial_palm.tolist(),
                    receiverPalmCenter=d.geom_xpos[m.geom("B_right_articulated_palm").id].tolist(),
                    predictedInterceptB=predicted.tolist(),
                    actualSourcePairHealthy=bool(healthy and all(hand_side(n) == 0 for n in trace.first)),
                )
        if not ok:
            break
    if alignment is not None:
        result.update(alignmentA=da.tolist(), alignmentB=db.tolist(),
                      predictedInterceptB=None if predicted is None else predicted.tolist(),
                      arrivalEstimateA=float(arrival))
    result.update(_outcome(d, actors, roots, trace, initial, releases, ok, stats))
    return result


def sweep(path, teacher, execute):
    motions = ((-.4, -.6, -.25, -.2, .12, .12), (-.4, -.6, -.25, -.2, .18, .12))
    for sep, xoff, roll in ((.55, .15, .2), (.6, .15, .2), (.65, .15, .25)):
        xml, fingers = make_pair(path, sep, x_offset=xoff)
        model = mj.MjModel.from_xml_string(xml)
        prep = prepare(model, teacher, fingers, .2, roll)
        print("PREP", json.dumps(prep[0]), flush=True)
        if not prep[0]["valid"]:
            continue
        for args in itertools.product(motions, (.25, .45), (.08, .18), (.2, .4)):
            row = execute(model, fingers, prep, (.03, 0., .3, -.3), *args)
            row.update(sep=sep, xoff=xoff, rollB=roll)
            print(json.dumps(row), flush=True)
