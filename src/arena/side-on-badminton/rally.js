import {
  SERVICE_POINT,
  SERVICE_TIME,
  DROP_TIME,
  servicePose,
  shortServe,
  serviceRates,
  serviceAction,
} from './service.js'
import { overheadSwing, strikeRates } from './smash.js'
import { soleClearance } from './sole.js'
import { groundedStroke } from './strokes.js'
import singles from './singles.json' with { type: 'json' }
import attack from './smash.json' with { type: 'json' }
import { block, blockIntercept, BLOCK_PREP, defense, prepareBlock } from './defense.js'
import {
  acrossBody,
  timeLanding,
  footwork,
  plant,
  READY,
  SPLIT,
  JUMP_PREP,
  LANDING_ADVANCE,
  PLAYER_DOF,
  SHUTTLE_OFFSET,
  LOWER_DOF,
} from './footwork.js'
import impact from './impact.json' with { type: 'json' }
import calibration from '../../../reports/sports/badminton-learning/racket-calibration.json' with { type: 'json' }

/** @type {import('./contract').Drill[]} */
export const DRILLS = ['rally', 'serve', 'drive', 'lift', 'backhand', 'clear', 'drop', 'smash', 'net']
export const TARGETS = {
  serve: [0.28, 3.58],
  drive: [0.89, 3.88],
  lift: [0.22, 5.3],
  backhand: [0.3, 4.79],
  clear: [0.46, 6.35],
  drop: [0.86, 2.31],
  smash: [0.5, 4.28],
  net: [0.35, 1.79],
}
const dt = 0.0005
const extraRise = 0.063
export const SMASH_HEIGHT = 1.99 + extraRise
const jumpApproachSpeed = 1.17
const guard = [
  0.03, -0.02, 0.12, -0.24, 0.29, 0.05, 0.1, 0.1, 0.03, 0.03, -0.79, -0.36, -0.41, 0.42, 0.68, 0.15, 0.2,
]
const strike = [
  0.12, 0, 0.04, 0.09, 0.38, 0.19, 0.48, 0.15, 0, 0, -1.25, -0.387, -0.645, 1.02, 0.95, 0.244, 0.163,
]
const overhead = [-2.21, -0.42, -0.43, 0.89, 0.15, 0.53, -0.53]
const backhand = [-1.11, 0.02, 0.51, 0.23, -1.39, 0.33, -0.37]
const rate = [1.95, 0.18, -0.36, 1.25, -0.27, 0.12, 0.9, -0.15, 0, 0.1]
const norm = (x) => Math.hypot(...x)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Solve the damped least squares problem J dq = e.
function solve(J, e, damping = 0.003) {
  const A = J.map((a, i) => [...J.map((b, j) => dot(a, b) + (i === j ? damping : 0)), e[i]])
  for (let i = 0; i < A.length; i++) {
    const p = A[i][i]
    for (let j = i; j <= A.length; j++) A[i][j] /= p
    for (let j = 0; j < A.length; j++) {
      if (j === i) continue
      const f = A[j][i]
      for (let k = i; k <= A.length; k++) A[j][k] -= f * A[i][k]
    }
  }
  return J[0].map((_, k) => A.reduce((s, r, i) => s + r.at(-1) * J[i][k], 0))
}

// Match the trained normal speed and jump to the predicted interception.
// For a shorter lift, turn a steeper angle down into the open court.
export function smashVelocity(p, target) {
  const depth = 1 - p[1]
  const slope = clamp((target[0] - p[0]) / (target[1] - p[1]), -0.24, 0.24)
  const speed = 13.25 / Math.hypot(1, slope)
  return [speed * slope, speed, clamp(-2.8 + 1.75 * (depth - 1.16), -3.24, -1.9)]
}
export function attackAction(p, incoming, target, policy = ZERO, attackBias = 0) {
  const outgoing = smashVelocity(p, target)
  // Keep the height relative to the airborne player in the fit's
  // calibration range. The higher contact permits a steeper, faster swing.
  const h = infer(attack, [p[2] - extraRise, ...incoming, ...outgoing])
  const a = h.map((x, i) => attack.bias[i] + attack.unit[i] * x)
  return [
    clamp(a[0] + policy.yaw, -0.28, 0.37),
    clamp(a[1] - 0.062 + policy.pitch, -0.08, 0.17),
    clamp(a[2] + 1.2 + attackBias + policy.power, 7.3, 10.6),
    // Keep both feet inside the tested landing window for the scissor step.
    clamp(a[3], 3.211, 3.22),
  ]
}
function infer(model, inputs) {
  let h = inputs.map((x, i) => (x - model.center[i]) / model.scale[i])
  for (const { weights, bias } of model.layers) {
    const last = weights.length === model.unit.length
    h = weights.map((row, i) => {
      const y = dot(row, h) + bias[i]
      return last ? y : Math.tanh(y)
    })
  }
  return h
}
const ZERO = { pitch: 0, yaw: 0, power: 0 }
const xyz = (x, j) => Array.from(x.subarray(j, j + 3))
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
const difference = (a, b) => a.map((x, i) => x - b[i])
const local = (p, side) => [0.5 + side * (p[0] - 0.5), 1 + side * (p[1] - 1), p[2]]
const vector = (v, side) => [side * v[0], side * v[1], v[2]]

// This computes an aim point for the motors. Only MuJoCo may touch live shuttle state.
function fly(x, v, t) {
  const p = x.slice(),
    u = v.slice()
  const n = Math.round(t / dt)
  for (let i = 0; i < Math.abs(n); i++) {
    if (n > 0) {
      const k = 1 - 0.0001 * norm(u)
      for (let j = 0; j < 3; j++) {
        u[j] *= k
        if (j === 2) u[j] -= 9.81 * dt
        p[j] += dt * u[j]
      }
    } else {
      for (let j = 0; j < 3; j++) p[j] -= dt * u[j]
      u[2] += 9.81 * dt
      const k = 0.5 * (1 + Math.sqrt(1 - 0.0004 * norm(u)))
      for (let j = 0; j < 3; j++) u[j] /= k
    }
  }
  return { p, v: u }
}
function aim(p, target, t) {
  const v = difference(target, p).map((x) => x / t)
  v[2] += 4.905 * t
  for (let i = 0; i < 11; i++) {
    const err = difference(target, fly(p, v, t).p)
    if (norm(err) < 0.0001) break
    for (let j = 0; j < 3; j++) v[j] += (1.64 * err[j]) / t
  }
  return fly(p, v, 0.006).v
}
export function predictImpact(position, incoming, outgoing, policy = ZERO, maxSpeed = 6.8) {
  const delta = difference(outgoing, incoming)
  const impulse = norm(delta)
  const n = delta.map((v) => v / impulse)
  const base = [
    Math.atan2(n[0], n[1]),
    Math.atan2(n[2], Math.hypot(n[0], n[1])),
    dot(n, incoming) + impulse / 1.49,
  ]
  const h = infer(impact, [...position, ...incoming, ...outgoing])
  const action = h.map((x, i) => base[i] + x * impact.unit[i])
  return [
    clamp(action[0] + policy.yaw, -0.65, 0.65),
    clamp(action[1] + policy.pitch, -0.1, 1.32),
    clamp(action[2] + policy.power, 1, maxSpeed),
  ]
}

/** @param {Partial<Record<import('./contract').Drill, import('./contract').Policy>>} [presets] */
export function createRally(engine, xml, presets = calibration.settings, tactics = singles) {
  const m = engine.MjModel.from_xml_string(xml)
  // Each side has three limited support axes and 29 joint motors. The last
  // six velocities are exclusively the free shuttle's translation and spin.
  if (
    m.nu !== SHUTTLE_OFFSET ||
    m.nv !== SHUTTLE_OFFSET + 6 ||
    m.nq !== SHUTTLE_OFFSET + 7 ||
    m.opt.timestep !== dt
  )
    throw Error('Unexpected rally model')
  const d = new engine.MjData(m)
  const probe = new engine.MjData(m)
  const id = (kind, name) => engine.mj_name2id(m, kind, name)
  const shuttle = id(1, 'sports_shuttle')
  const faces = [0, 1].map((i) => id(5, 'racket_face' + i))
  const shoeHeight = [0, 1].map((player) => soleClearance(engine, m, player))
  const torque = new engine.DoubleBuffer(m.nv)
  const acceleration = new Array(m.nv).fill(0)
  const motions = []
  const vel = new Float64Array(SHUTTLE_OFFSET)
  const acc = new Float64Array(SHUTTLE_OFFSET)
  const goal = new Float64Array(SHUTTLE_OFFSET)
  const zero = new Array(17).fill(0)
  const center = (data, i = 0) => Array.from(data.geom_xpos.subarray(3 * faces[i], 3 * faces[i] + 3))
  const axis = (data, i = 0) => [0, 3, 6].map((j) => data.geom_xmat[9 * faces[i] + j])
  function kinematics(q) {
    probe.qpos.set(q, LOWER_DOF)
    // Finite differences only read the racket geometry. Leave contact and
    // force solves to the live court instead of repeating them for each joint.
    engine.mj_fwdKinematics(m, probe)
    return [...center(probe), ...axis(probe)]
  }
  function jacobian(q, x, start) {
    const J = x.map(() => [])
    for (let i = start; i < 17; i++) {
      const val = q[i]
      q[i] += 1e-5
      const y = kinematics(q)
      q[i] = val
      for (let j = 0; j < x.length; j++) J[j].push((y[j] - x[j]) * 1e5)
    }
    return J
  }
  function plan(intercept, [yaw, pitch, speed], jumpShot = false, lunge = false, serving = false) {
    const n = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)]
    const target = [...intercept.map((p, i) => p - 0.021 * n[i]), ...n]
    const q = serving ? servicePose(yaw) : [...strike]
    if (lunge) q.splice(0, 7, 0.21, -0.048, 0.205, 0.52, 0.83, -0.24, 1.05)
    if (jumpShot) q.splice(10, 7, -2.63, -0.55, -0.32, 1.29, 0.07, 1.1, -0.46)
    else if (!serving && intercept[0] < 0.05) q.splice(10, 7, ...backhand)
    else if (intercept[2] > 1.36) q.splice(10, 7, ...overhead)
    for (let j = 0; j < 8; j++) {
      const x = kinematics(q)
      const err = x.map((v, i) => target[i] - v)
      if (norm(err) < 1e-5) break
      const dq = solve(jacobian(q, x, jumpShot ? 0 : 10), err)
      if (jumpShot) for (let i = 0; i < 3; i++) q[i] = clamp(q[i] + dq[i], -0.29, 0.29)
      for (let i = 10; i < 17; i++)
        q[i] = clamp(
          q[i] + dq[jumpShot ? i : i - 10],
          m.jnt_range[2 * LOWER_DOF + i * 2] + 0.1,
          m.jnt_range[2 * LOWER_DOF + i * 2 + 1] - 0.1,
        )
    }
    const x = kinematics(q)
    const J = jacobian(q, x, 0).slice(0, 3)
    // A smash only constrains speed along the string-bed normal, leaving
    // the shoulder and elbow free to swing through a near-extended pose.
    if (jumpShot) {
      const v = strikeRates(J, n, speed)
      return { q, v, keys: overheadSwing(guard, q, v, zero) }
    }
    const v = serving ? serviceRates(J, n, speed, solve) : [...rate]
    if (!serving) {
      const residual = n.map((x, i) => x * speed - v.reduce((s, r, j) => s + r * J[i][j], 0))
      v.push(
        ...solve(
          J.map((r) => r.slice(10)),
          residual,
          0.002,
        ).map((x) => clamp(x, -16, 16)),
      )
    }
    const reach = (amount) =>
      q.map((p, i) =>
        clamp(
          p + v[i] * amount,
          m.jnt_range[2 * LOWER_DOF + 2 * i] + 0.015,
          m.jnt_range[2 * LOWER_DOF + 2 * i + 1] - 0.015,
        ),
      )
    return {
      q,
      v,
      keys: serving
        ? shortServe(q, v, reach, guard, zero)
        : [
            [-0.46, guard, zero],
            [-0.175, reach(-0.1), zero],
            [0, q, v],
            [0.17, reach(0.093), zero],
            [0.67, guard, zero],
          ],
    }
  }
  const { jump, steps, stance, support, close: releaseFeet } = footwork(engine, m, probe, solve)
  function smash(at, hit, action) {
    const motion = plan([0.155, -0.74, 1.702], action, true)
    const leap = jump(at, hit, action[3])
    return { ...motion, hit, leap, finish: [0, LANDING_ADVANCE], stroke: 'smash', action }
  }
  function motionAt(player, time) {
    const motion = motions[player]
    return motion?.previous && time < motion.previous.leap.end ? motion.previous : motion
  }
  // Lead the racket with the free arm and a shoulder turn. The offset
  // 64[s(1-s)]³ and both derivatives vanish before the contact window,
  // so the contact controller keeps its learned orientation and speed targets.
  function prepare(start, { leap, keys, stroke, late }, t) {
    if (leap || late || stroke === 'serve' || stroke === 'block') return
    const begin = Math.max(keys[0][0], -0.63)
    const end = -0.08
    if (t <= begin || t >= end) return
    const duration = end - begin
    const s = (t - begin) / duration
    const u = s * (1 - s)
    const position = 64 * u ** 3
    const speed = (192 * u * u * (1 - 2 * s)) / duration
    const acceleration = (384 * u * (1 - 5 * u)) / (duration * duration)
    function turn(joint, angle) {
      goal[start + joint] += position * angle
      vel[start + joint] += speed * angle
      acc[start + joint] += acceleration * angle
    }
    const overhead = stroke === 'clear' || stroke === 'drop'
    const backhand = stroke === 'backhand'
    turn(0, backhand ? 0.14 : -0.16)
    turn(1, backhand ? 0.03 : -0.055)
    turn(3, backhand ? 0.15 : overhead ? -0.7 : -0.36)
    turn(4, backhand ? 0.3 : 0.16)
    turn(6, 0.17)
    turn(11, -0.22)
  }
  function target(player, time) {
    const base = PLAYER_DOF * player
    const motion = motionAt(player, time)
    const leap = motion?.leap
    if (leap && time >= motion.hit && !leap.braking) {
      timeLanding(leap, motion.hit, d.qpos[base + 2])
      leap.braking = true
    }
    const path = leap && time >= leap.start ? leap.keys : motion?.path
    if (path && time < path.at(-1)[0] && time >= path[0][0]) spline(path, time, base)
    else {
      goal.set(path ? path[time < path[0][0] ? 0 : path.length - 1][1] : stance, base)
      vel.fill(0, base, base + LOWER_DOF)
      acc.fill(0, base, base + LOWER_DOF)
    }
    const start = base + LOWER_DOF
    const { keys, hit } = motion ?? {}
    const t = time - hit
    if (!keys || t < keys[0][0] || t >= keys.at(-1)[0]) {
      goal.set(guard, start)
      vel.fill(0, start, start + 17)
      acc.fill(0, start, start + 17)
    } else spline(keys, t, start)
    if (keys && motion.stroke) prepare(start, motion, t)
    if (path && time > path[0][0] && time < path.at(-1)[0]) {
      // Lead the shuffle with the trunk and open the free arm for balance.
      const duration = path.at(-1)[0] - path[0][0]
      const s = (time - path[0][0]) / duration
      const dx = (path.at(-1)[1][0] - path[0][1][0]) / duration
      const dy = (path.at(-1)[1][1] - path[0][1][1]) / duration
      const speed = Math.hypot(dx, dy)
      const shift = (j, amount) => {
        goal[start + j] += amount * 16 * s * s * (1 - s) * (1 - s)
        vel[start + j] += (amount * 32 * s * (1 - s) * (1 - 2 * s)) / duration
        acc[start + j] += (amount * 32 * (1 - 6 * s + 6 * s * s)) / (duration * duration)
      }
      shift(0, -0.24 * dx)
      shift(1, 0.08 * dx)
      shift(2, 0.105 * dy + 0.04 * speed)
      shift(3, 0.27 * dx + 0.22 * dy)
      shift(4, 0.2 * speed)
      shift(6, 0.13 * speed)
      shift(10, -0.1 * dy)
    }
  }
  function spline(keys, t, start) {
    let k = 0,
      end = keys.length - 1
    while (end - k > 1) {
      const mid = (k + end) >> 1
      if (t >= keys[mid][0]) k = mid
      else end = mid
    }
    const [a, p, u] = keys[k],
      [b, q, v] = keys[k + 1]
    const h = b - a,
      s = (t - a) / h
    for (let j = 0; j < p.length; j++) {
      const c0 = p[j],
        c1 = u[j] * h,
        c2 = 3 * (q[j] - p[j]) - 2 * c1 - v[j] * h,
        c3 = 2 * (p[j] - q[j]) + c1 + v[j] * h
      goal[start + j] = c0 + s * (c1 + s * (c2 + s * c3))
      vel[start + j] = (c1 + s * (2 * c2 + 3 * s * c3)) / h
      acc[start + j] = (2 * c2 + 6 * s * c3) / (h * h)
    }
  }
  // Keep local joint damping when the larger motors run out of force.
  // Feeding all tracking errors through the coupled inertia matrix lets a
  // clipped hip motor drive a light ankle away from its target.
  const gains = [30, 30, 26, 0.17, 0.24, 0.033, 0.085, 0.01, 0.007, 0.17, 0.24, 0.033, 0.085, 0.01, 0.007]
  const swingGain = [
    0.13, 0.26, 0.25, 0.07, 0.07, 0.017, 0.03, 0.006, 0.006, 0.006, 0.1, 0.08, 0.025, 0.05, 0.009, 0.009,
    0.009,
  ]
  const feedback = new Float64Array(SHUTTLE_OFFSET)
  function control() {
    target(0, d.time)
    target(1, d.time)
    const q = d.qpos,
      v = d.qvel
    const near = motionAt(0, d.time),
      far = motionAt(1, d.time)
    for (let i = 0; i < SHUTTLE_OFFSET; i++) {
      const j = i % PLAYER_DOF
      const motion = i < PLAYER_DOF ? near : far
      const correction = 180 * (vel[i] - v[i]) + 8100 * (goal[i] - q[i])
      acceleration[i] = acc[i] + (j < LOWER_DOF ? 0 : correction)
      if (j < LOWER_DOF) feedback[i] = gains[j] * correction
      else if (motion?.leap) {
        // A heavy shoulder can saturate on the way up. Damp each joint
        // locally so its tracking error cannot wrench the wrist off plane.
        const error = vel[i] - v[i] + 40 * (goal[i] - q[i])
        acceleration[i] = acc[i] + clamp(120 * error, -180, 180)
        feedback[i] = 220 * swingGain[j - LOWER_DOF] * error
      } else if (motion?.stroke !== 'clear' && Math.abs(correction) > 180) {
        // The standing clear needs full coupled acceleration to release the cork.
        acceleration[i] = acc[i] + clamp(0.9 * correction, -180, 180)
        feedback[i] = 0.22 * swingGain[j - LOWER_DOF] * correction
      } else feedback[i] = 0
    }
    engine.mj_mulM(m, d, torque, acceleration)
    const tau = torque.GetView(),
      bias = d.qfrc_bias,
      ctrl = d.ctrl
    for (let player = 0; player < 2; player++) {
      const { path, leap } = (player === 0 ? near : far) ?? {}
      const jumping = leap && d.time >= leap.start && d.time <= leap.end
      support(d, tau, player, jumping ? leap.keys : path, jumping ? leap : undefined)
    }
    for (let i = 0; i < SHUTTLE_OFFSET; i++) ctrl[i] = tau[i] + bias[i] + feedback[i]
    for (let player = 0; player < 2; player++) {
      const { leap } = (player === 0 ? near : far) ?? {}
      if (leap && d.time >= leap.start && d.time <= leap.end) ctrl[PLAYER_DOF * player + 2] = 0
    }
  }
  let releaseTime = 0
  function drag() {
    const v = d.qvel,
      p = d.xmat,
      j = 9 * shuttle,
      a = d.xfrc_applied,
      off = 6 * shuttle
    const speed = Math.hypot(v[SHUTTLE_OFFSET], v[SHUTTLE_OFFSET + 1], v[SHUTTLE_OFFSET + 2])
    const c = -0.001 * speed
    for (let i = 0; i < 3; i++) {
      const ix = (i + 1) % 3,
        iy = (i + 2) % 3
      a[off + i] = c * v[SHUTTLE_OFFSET + i]
      const omega = p[j + i * 3] * v[SHUTTLE_OFFSET + 3] + p[j + i * 3 + 1] * v[SHUTTLE_OFFSET + 4]
      a[off + 3 + i] =
        0.045 *
          c *
          (p[j + 3 * ix + 2] * v[SHUTTLE_OFFSET + iy] - p[j + 3 * iy + 2] * v[SHUTTLE_OFFSET + ix]) -
        0.000002 * (omega + p[j + 3 * i + 2] * v[SHUTTLE_OFFSET + 5]) -
        0.0000125 * speed * omega
    }
    // A stationary guide hand supports just the shuttle's weight until
    // release. A shuttle knocked free early must also fall under gravity.
    if (d.time < releaseTime && speed < 0.01) a[off + 2] -= m.body_mass[shuttle] * m.opt.gravity[2]
  }
  function step() {
    control()
    drag()
    engine.mj_step(m, d)
  }
  function feed(pos, v, direction = v) {
    releaseTime = 0
    engine.mj_resetData(m, d)
    // The leg Jacobians depend on the probe's subtree COM. A previous arm
    // solve must not change the starting conditions of a replay.
    engine.mj_resetData(m, probe)
    probe.qpos.set(stance)
    motions.length = 0
    d.qpos.set(stance, 0)
    d.qpos.set(stance, PLAYER_DOF)
    d.qpos.set(guard, LOWER_DOF)
    d.qpos.set(guard, PLAYER_DOF + LOWER_DOF)
    d.qpos.set(pos, SHUTTLE_OFFSET)
    const n = direction.map((x) => -x / norm(direction)),
      w = Math.sqrt(0.5 * (1 + n[2]))
    d.qpos.set(w === 0 ? [0, 1, 0, 0] : [w, -n[1] / (2 * w), n[0] / (2 * w), 0], SHUTTLE_OFFSET + 3)
    d.qvel.set(v, SHUTTLE_OFFSET)
    engine.mj_forward(m, d)
  }
  const net = new Set(['net', 'net_post_left', 'net_post_right'].map((name) => id(5, name)))
  const floor = id(5, 'floor')
  const cork = id(5, 'shuttle_cork')
  const skirt = id(5, 'shuttle_skirt')
  const racket = [0, 1].map((i) => id(1, 'sports_racket' + i))
  let currentDrill
  let rng
  const random = () => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 4294967296
  const jitter = (a) => (random() * 2 - 1) * a
  // Recover the actual state at a descending interception, including drag.
  function intercept(z) {
    const p = xyz(d.qpos, SHUTTLE_OFFSET),
      v = xyz(d.qvel, SHUTTLE_OFFSET)
    for (let i = 1; i < 3600; i++) {
      const c = 1 - 0.0001 * norm(v)
      for (let j = 0; j < 3; j++) {
        v[j] *= c
        if (j === 2) v[j] -= 9.81 * dt
        p[j] += v[j] * dt
      }
      if (p[2] <= z && v[2] < 0) return { p, v, t: d.time + i * dt }
    }
  }
  function mount(player, position, velocity, hit, stroke, target, t, policy, initial = false) {
    const side = 1 - 2 * player
    const p = local(position, side),
      incoming = vector(velocity, side)
    // An early counter can arrive while the attacker is still landing.
    // Finish absorbing the impact before starting another approach.
    const prior = motions[player]
    const previous = prior?.leap && prior.hit + prior.keys.at(-1)[0] > d.time ? prior : undefined
    const start = previous ? Math.max(previous.leap.end, d.time) : d.time
    const current = previous
      ? previous.leap.keys.at(-1)[1].slice(0, 2)
      : Array.from(d.qpos.slice(PLAYER_DOF * player, PLAYER_DOF * player + 2))
    const counter = stroke === 'block' ? defense(p, current) : undefined
    const jumping = stroke === 'smash'
    const lunge = !initial && !counter && p[1] > -0.22 && p[2] < 1.34 && stroke !== 'backhand'
    // Move behind a wide serve instead of stretching the racket arm across the sideline.
    const returningServe = !initial && motions[1 - player]?.stroke === 'serve'
    const wide = returningServe ? clamp((p[0] - current[0]) * 0.18, 0, 0.08) : 0
    const reach =
      (stroke === 'serve' ? [SERVICE_POINT[0] + 0.135, SERVICE_POINT[1] + 0.96] : counter?.reach) ??
      (jumping
        ? [0.29, 0.22]
        : lunge
          ? [0.52, 0.476]
          : stroke === 'clear'
            ? [0.34, 0.16]
            : stroke === 'backhand'
              ? [-0.19, 0.44]
              : p[2] > 1.36
                ? [0.27, 0.179]
                : [0.635 - wide, 0.31])
    const offset = [p[0] + 0.135 - reach[0], p[1] + 0.96 - reach[1]]
    const travel = hit - start
    if (initial) {
      current[0] = offset[0] + (stroke === 'serve' ? 0 : 0.095)
      current[1] = offset[1] - (stroke === 'serve' ? 0 : 0.055)
      d.qpos.set(current, PLAYER_DOF * player)
    }
    const dist = norm(difference(offset, current))
    // Finish the approach before the countermovement begins.
    const plantTime = jumping ? JUMP_PREP : 0.09
    // Brake earlier when retreating across the body to keep the trailing ankle loaded.
    const diagonal = Math.min((current[0] - offset[0]) / 0.68, (current[1] - offset[1]) / 0.48)
    const pace = retreatPace(
      offset[0] - current[0],
      offset[1] - current[1],
      1.43 - 0.21 * clamp(diagonal, 0, 1),
      1.075,
    )
    const reachLimit = Math.max(
      0.001,
      (travel - plantTime) * (jumping ? jumpApproachSpeed : counter ? 0.9 : pace),
    )
    // Brake on a lost retreat instead of driving into a last-second plant.
    const late = dist > reachLimit + (counter ? 0.05 : 0.115)
    const reachDistance = late && offset[1] < current[1] ? 0.86 * reachLimit : reachLimit
    const destination = offset.map(
      (x, j) => current[j] + (x - current[j]) * Math.min(1, reachDistance / Math.max(0.0001, dist)),
    )
    const finish = lunge
      ? [-0.042, 0.104]
      : initial || jumping
        ? READY
        : plant(destination[1] - current[1], counter?.backhand ?? stroke === 'backhand', p[2] > 1.36)
    const rel = [p[0] - destination[0], p[1] - destination[1], p[2] - finish[0]]
    if (!initial && travel < (counter ? BLOCK_PREP : 0.43)) return false
    const path = steps(
      current,
      destination,
      start,
      hit - plantTime,
      undefined,
      motions[player]?.finish,
      finish,
    )
    if (late) {
      // The legs cannot make the planned strike. Still reach out in the
      // direction of the cork with an open face, then bring the racket back
      // up as the feet settle. A save has to come from physical contact.
      const sideReach = clamp(rel[0] + 0.135, -0.33, 0.58)
      const forwardReach = clamp(rel[1] + 0.96, 0.26, 0.54)
      const touch = [sideReach - 0.135, forwardReach - 0.96, clamp(rel[2] - 0.15, 0.71, 1.39)]
      const { q } = plan(touch, [0.05, 0.57, 0], false, forwardReach > 0.43)
      const startPose = counter ? prior.keys.at(-2)[1] : guard
      const keys = [
        [-Math.min(travel, 0.51), startPose, zero],
        [0.045, q, zero],
        [0.52, guard, zero],
      ]
      motions[player] = { path, finish, previous, keys, hit, late, stroke }
      return false
    }
    if (jumping) {
      const action = attackAction(
        p,
        incoming,
        local(target, side),
        player === 0 ? policy : ZERO,
        currentDrill === 'rally' ? tactics.smash : undefined,
      )
      motions[player] = { ...smash(destination, hit, action), path, target }
      return true
    }
    const v = aim(p, local(target, side), t)
    const action =
      stroke === 'serve'
        ? serviceAction(v, policy)
        : predictImpact(
            rel,
            incoming,
            v,
            player === 0 ? policy : undefined,
            stroke === 'lift' && !initial ? tactics.power : undefined,
          )
    const motion = plan(rel, action, false, lunge, stroke === 'serve')
    // Start winding up during the approach. A late backhand can saturate
    // the 5 Nm wrist motor and overshoot the pitch limit.
    if (!initial) motion.keys[0][0] = -Math.min(0.63, travel)
    if (initial && stroke !== 'serve') motion.keys[0][0] = -0.645
    groundedStroke(motion, stroke)
    if (counter) block(motion, travel, counter.backhand)
    if (previous) {
      const first = PLAYER_DOF * player + LOWER_DOF
      spline(previous.keys, start - previous.hit, first)
      motion.keys[0] = [
        -travel,
        Array.from(goal.slice(first, first + 17)),
        Array.from(vel.slice(first, first + 17)),
      ]
    }
    motions[player] = { ...motion, hit, path, finish, stroke, action, target, v, previous }
    return true
  }
  const service = [SERVICE_POINT[2], 2.06, [0, 0, -1.21], 1.022]
  const feeds = {
    // Contact height, depth from the net, incoming velocity, flight duration.
    rally: service,
    serve: service,
    drive: [1.335, 1.47, [0.15, -3.74, -2.94], 0.946],
    lift: [0.82, 1.16, [0.2, -2.62, -4.1], 1.38],
    backhand: [1.13, 1.38, [-0.49, -2.91, -3.98], 1.07],
    clear: [1.465, 1.16, [0.04, -3.42, -4.63], 1.51],
    drop: [1.594, 1.08, [0.12, -2.41, -3.61], 0.85],
    smash: [SMASH_HEIGHT, 1.075, [0.02, -2.36, -4.66], 0.55],
    net: [0.94, 0.63, [-0.03, -2.32, -4.11], 0.96],
  }
  // Browser training starts at the shipped calibration. Reset removes
  // only the user's adjustments. The all-drill evaluation passes no presets.
  function commands(drill, policy = ZERO) {
    // The old forehand preset does not apply to the dedicated service fit.
    const base = drill === 'serve' ? ZERO : (presets[drill] ?? ZERO)
    return {
      yaw: base.yaw + policy.yaw,
      pitch: base.pitch + policy.pitch,
      power: base.power + policy.power,
    }
  }
  function reset({ drill = 'rally', seed = 1, policy, server = 0, serviceRight = true } = {}) {
    if (!DRILLS.includes(drill)) throw Error('Unknown badminton drill')
    currentDrill = drill
    rng = seed >>> 0
    const [h, depth, entry, t] = feeds[drill]
    const serve = drill === 'rally' || drill === 'serve'
    if (drill !== 'rally') server = 0
    const side = 1 - 2 * server
    const game = drill === 'rally'
    const x = game
      ? serviceRight
        ? 0.78
        : 0.018
      : drill === 'backhand'
        ? -0.06
        : drill === 'serve'
          ? 0.84
          : 0.5
    // Draw the same offsets for every seed. The guide hand fixes the
    // release height and speed, so these two amplitudes are zero on serve.
    const contact = [
      x + jitter(0.06),
      1 - depth + jitter(0.049),
      h + jitter(serve ? 0 : drill === 'smash' || drill === 'clear' ? 0.015 : 0.032),
    ]
    const v = entry.map((x) => (x === 0 ? x : x + jitter(serve ? 0 : 0.12)))
    const duration = serve ? SERVICE_TIME : drill === 'smash' ? 0.87 : 0.67
    if (serve) {
      // The skirt points up towards the fingers. The 125 ms free drop
      // covers 76 mm before the strings meet the cork.
      const held = [contact[0], contact[1], contact[2] + 0.076]
      feed(local(held, side), [0, 0, 0], vector([0, -0.53, -0.848], side))
      releaseTime = SERVICE_TIME - DROP_TIME
    } else {
      const start = fly(contact, v, -duration)
      feed(local(start.p, side), vector(start.v, side))
    }
    const target = game
      ? [0.5 + (serviceRight ? -1 : 1) * (0.46 + jitter(0.082)), 3.57 + jitter(0.12), 0.021]
      : [...TARGETS[drill], 0.021]
    mount(
      server,
      local(contact, side),
      vector(v, side),
      duration,
      serve ? 'serve' : drill,
      local(target, side),
      t,
      commands(drill, policy),
      true,
    )
    const waiting = stance.slice()
    waiting[0] = game ? (serviceRight ? 1.01 : 0.22) : -2.46
    waiting[1] = game ? -0.29 : 0
    // Load the receiver’s knees early enough to keep both feet still during service.
    const position = waiting.slice(0, 2)
    motions[1 - server] = game
      ? { path: steps(position, position, 0, duration - 0.26, undefined, READY, SPLIT), finish: SPLIT }
      : { path: [[0, waiting]] }
    d.qpos.set(waiting, PLAYER_DOF * (1 - server))
    if (serve) d.qpos.set(motions[server].keys[0][1], PLAYER_DOF * server + LOWER_DOF)
    engine.mj_forward(m, d)
  }
  // Leave time to unload the trailing foot. Recovery has less urgency
  // than a timed interception and can use the slower of the two limits.
  function retreatPace(dx, dy, pace, limit) {
    // Plant the outside foot before transferring the hips across a diagonal lunge.
    if (dx < -0.6 && dy > 0.6) return Math.min(pace, 1.26)
    if (dy > -0.16) return pace
    if (acrossBody(dx, dy)) return Math.min(pace, limit)
    if (dy < -0.9) return Math.min(pace, 1.11)
    // On a deep forehand the player must brake before straightening up
    // for the overhead. Keep the final plant under the hip.
    return dx > 0 && dy < -0.45 && Math.hypot(dx, dy) > 1 ? Math.min(pace, 1.26) : pace
  }
  // After a hit, use the opponent's predicted contact time to get back to
  // base. Start in follow-through and leave a short two-foot plant to react.
  function recover(player, time, blocking = false) {
    const motion = motions[player]
    const from = motion.path.at(-1)[1].slice(0, 2)
    // Follow in behind a drop. Keep the guard within blocking reach on
    // a short lift, but make room for a deeper overhead after a soft reply.
    let base = -0.165
    if (motion.stroke === 'drop') base = 0.16
    else if (!blocking && motion.stroke === 'lift') base = -0.245
    else if (!blocking && ['net', 'block', 'clear'].includes(motion.stroke)) base = -tactics.home
    const delta = [0.46 - from[0], base - from[1]]
    const start = d.time + 0.058,
      end = time - 0.042
    if (end - start < 0.32 || norm(delta) < 0.105) return
    const fraction = Math.min(
      0.96,
      ((end - start) * retreatPace(delta[0], delta[1], 1.25, 0.76)) / norm(delta),
    )
    motion.path = steps(
      from,
      from.map((x, i) => x + fraction * delta[i]),
      start,
      end,
      undefined,
      motion.finish,
      SPLIT,
    )
    motion.finish = SPLIT
  }
  function receive(player, prior, policy) {
    const side = 1 - 2 * player
    const last = motions[1 - player].stroke
    const current = Array.from(d.qpos.slice(PLAYER_DOF * player, PLAYER_DOF * player + 2))
    if (last === 'smash') {
      const sample = blockIntercept(intercept, side, current, d.time)
      if (!sample) return
      const { p, v, t } = sample
      const shot = defense(local(p, side), current)
      mount(player, p, v, t, 'block', local(shot.target, side), shot.flight, policy)
      return
    }
    const high = last === 'lift' || last === 'clear'
    const overhead = high && intercept(SMASH_HEIGHT)
    if (overhead && local(overhead.p, side)[1] > -0.9) {
      // Only attack a short lift when there is time to get behind it, plant
      // both feet and jump. Leave deeper lifts for a standing overhead.
      const sample = intercept(SMASH_HEIGHT + jitter(0.014))
      if (sample) {
        const { p, v, t } = sample
        const [x, y] = local(p, side)
        const distance = Math.hypot(x - 0.155 - current[0], y + 0.74 - current[1])
        if (
          y > -0.58 &&
          y < 0.49 &&
          t - d.time > 0.78 &&
          distance < (t - d.time - JUMP_PREP) * jumpApproachSpeed
        ) {
          const sideLine = prior > 7 && random() < 0.58
          const dx = sideLine ? (random() < 0.5 ? -1.05 : 1.05) : random() < 0.55 ? -0.32 : 0.45
          const width = 0.5 + dx + jitter(0.09)
          const attack = local([width, 2.83, 0.89], side)
          recover(1 - player, t, true)
          if (mount(player, p, v, t, 'smash', attack, 0.4, policy)) prepareBlock(motions[1 - player], t)
          return
        }
      }
    }
    const desired =
      last === 'net'
        ? 0.962 + jitter(0.034)
        : high
          ? 1.517 + jitter(0.025)
          : random() < 0.72
            ? 1.064 + jitter(0.038)
            : 1.283 + jitter(0.055)
    const sample = intercept(desired)
    if (!sample) return
    const { p, v, t } = sample
    if ((p[1] - 1) * side >= -0.1) return
    recover(1 - player, t)
    const rel = local(p, side)
    const across =
      (last === 'serve' && rel[0] < Math.max(0.325, current[0] - 0.38)) ||
      rel[0] < 0.16 ||
      (current[0] > 0.9 && rel[0] < 0.255)
    const attacking = prior >= 7 && random() < Math.min(0.85, 0.14 * (prior - 6))
    const stroke = high ? 'drop' : across ? 'backhand' : p[2] < 1.13 ? 'lift' : 'drive'
    const long = stroke === 'lift'
    const depth = long
      ? (last === 'net' ? 3.065 : tactics.deep) + jitter(0.13)
      : high
        ? 0.99 + jitter(0.16)
        : 2.16 + jitter(0.385)
    // After a backhand exchange, play down the line to the open forehand.
    const redirect = last === 'backhand' && stroke === 'backhand'
    const width =
      (random() < 0.5 && !redirect ? 1 : -1) *
      (attacking
        ? 1.81 + jitter(0.22)
        : long
          ? tactics.width + jitter(0.2)
          : redirect
            ? 1.32 + jitter(0.22)
            : 1.1 + jitter(0.25))
    const target = local([0.5 + width, 1 + depth, long ? 1.525 : 1.13], side)
    const drive = stroke === 'drive'
    const flight =
      (long ? 1.275 : high ? 0.91 : drive ? 0.794 - tactics.pace : 0.95 - tactics.pace) + jitter(0.041)
    if (last === 'drop' && rel[1] > -0.48 && !across && !attacking) {
      // A soft reply to a tight drop pulls the other player to the net.
      const net = local([0.55 + 0.14 * (rel[0] - 0.5) + jitter(0.6), 2.34 + jitter(0.105), 1.01], side)
      mount(player, p, v, t, 'net', net, 0.885, policy)
      return
    }
    if (last === 'lift' && !attacking && rel[0] > 0.58 && rel[1] > -1.95 && random() < 0.74) {
      const clear = local([1.43 + jitter(0.23), 1 + tactics.deep + jitter(0.18), 1.52], side)
      mount(player, p, v, t, 'clear', clear, 1.308, policy)
      return
    }
    if (long && !attacking && (prior <= 3 || random() < tactics.shortChance)) {
      const short = local(
        [0.46 + jitter(0.22), (last === 'net' ? 2.75 : 2.545) + jitter(0.115), 1.55],
        side,
      )
      mount(player, p, v, t, stroke, short, 1.225 + jitter(0.065), policy)
    } else mount(player, p, v, t, stroke, target, flight, policy)
  }
  function* run(options = {}, hz = 60, sampleImpacts = false) {
    const { drill = 'rally', policy, serviceRight } = options
    const server = drill === 'rally' ? (options.server ?? 0) : 0
    reset(options)
    const contacts = [],
      clearances = []
    const state = { contacts, clearances, landing: null, winner: null, reason: '', netHit: false }
    let active = null,
      end = Infinity,
      lastCrossing = -1,
      impactTick = -Infinity
    let prev = xyz(d.qpos, SHUTTLE_OFFSET),
      lastTime = 0
    for (let i = 1; i <= 48000; i++) {
      step()
      const p = xyz(d.qpos, SHUTTLE_OFFSET)
      let onRacket = false
      if (d.ncon && end === Infinity) {
        const set = d.contact
        for (let j = 0; j < d.ncon; j++) {
          const ct = set.get(j)
          const a = ct.geom1,
            b = ct.geom2,
            dist = ct.dist
          ct.delete()
          if (dist > 0) continue
          const other = a === cork || a === skirt ? b : b === cork || b === skirt ? a : -1
          if (other === -1) {
            const offender = net.has(a) ? b : net.has(b) ? a : -1
            if (offender !== -1) {
              const player = racket.indexOf(m.geom_bodyid[offender])
              if (player !== -1) {
                state.reason = 'fault'
                state.winner = 1 - player
                end = d.time + 0.32
                break
              }
            }
            continue
          }
          if (other === floor) {
            impactTick = i
            state.landing = p
            const inside = Math.abs(p[0] - 0.5) <= 2.59 && Math.abs(p[1] - 1) <= 6.7
            const last = contacts.at(-1)?.player ?? server
            const cleared = lastCrossing === contacts.length - 1 && contacts.length > 0
            const serve = local(p, 1 - 2 * server)
            const diagonal = drill === 'serve' || (drill === 'rally' && contacts.length === 1)
            const service =
              !diagonal ||
              (serve[1] >= 2.98 && (serviceRight === false ? serve[0] >= 0.5 : serve[0] <= 0.5))
            const legal =
              inside &&
              service &&
              cleared &&
              clearances.at(-1) > -0.035 &&
              (p[1] - 1) * (1 - 2 * last) > 0
            state.winner = legal ? last : 1 - last
            state.reason = legal ? 'in' : !inside || !service ? 'out' : state.netHit ? 'net' : 'short'
            end = d.time + 0.315
            break
          }
          if (net.has(other)) {
            if (!state.netHit) impactTick = i
            state.netHit = true
            continue
          }
          const player = racket.indexOf(m.geom_bodyid[other])
          if (player === -1) {
            state.reason = 'body'
            state.winner = m.geom_bodyid[other] < id(1, 'pelvis1') ? 1 : 0
            end = d.time + 0.32
            break
          }
          // Contact before the hand lets go faults the server. Do not start
          // a rally or schedule a receiver from a bump against the shaft.
          if (d.time < releaseTime) {
            state.reason = 'fault'
            state.winner = 1 - server
            end = d.time + 0.32
            break
          }
          onRacket = true
          if (!active) {
            impactTick = i
            active = {
              player,
              time: d.time,
              position: p,
              stroke: motions[player]?.stroke ?? 'block',
              airborne: Boolean(
                motions[player]?.leap &&
                shoeHeight[player](d) > 0.003 &&
                d.qpos[PLAYER_DOF * player + 2] > 0.08,
              ),
              exitSpeed: 0,
              face: faces[player] === other,
              cork: a === cork || b === cork,
            }
            if (contacts.at(-1)?.player === player) {
              state.reason = 'double'
              state.winner = 1 - player
              end = d.time + 0.32
            }
            contacts.push(active)
          }
        }
        set.delete()
      }
      // One sustained contact is a single strike. Wait for actual separation
      // before sampling outgoing velocity or accepting a second hit.
      if (active && !onRacket && d.time - active.time >= 0.009) {
        active.exitVelocity = xyz(d.qvel, SHUTTLE_OFFSET)
        active.exitSpeed = norm(active.exitVelocity)
        if (active.stroke === 'smash' && active.exitVelocity[2] >= 0) active.stroke = 'drive'
        if (drill === 'rally' && end === Infinity)
          receive(1 - active.player, contacts.length, commands(drill, policy))
        active = null
      }
      if (end === Infinity && contacts.length && lastCrossing !== contacts.length - 1) {
        const side = 1 - 2 * contacts.at(-1).player
        if ((prev[1] - 1) * side < 0 && (p[1] - 1) * side >= 0) {
          const f = (1 - prev[1]) / (p[1] - prev[1])
          clearances.push(prev[2] + (p[2] - prev[2]) * f - 1.524 - 0.035)
          lastCrossing = contacts.length - 1
        }
      }
      prev = p
      if (d.time >= end) break
      // Keep the regular sampling clock. Around contact the cork can reverse
      // within a single interval, so playback also needs the actual strike and
      // the early rebound at 0.5, 2 and 4 ms. Training still sees uniform samples.
      const due = d.time >= lastTime + 1 / hz - dt * 0.5
      if (due) lastTime += 1 / hz
      const age = i - impactTick
      if (due || (sampleImpacts && (age === 0 || age === 1 || age === 4 || age === 8))) yield state
    }
    if (!state.reason) state.reason = 'time'
    return state
  }
  // The view uses the lab's body and equipment indices. Resolve the two
  // independently simulated players into that layout without altering poses.
  function snapshot(meta) {
    function source(kind, name, player) {
      const index = id(kind, name + player)
      return index === -1 ? id(kind, name) : index
    }
    const mappings = [0, 1].map((player) => ({
      bodies: meta.bodies.map((b) => [b.id, source(1, b.name, player)]),
      geoms: meta.geoms.map((g) => [g.id, source(5, g.name, player)]),
    }))
    const n = Math.max(...meta.geoms.map((g) => g.id)) + 1
    function read(player) {
      const bodyPos = new Float64Array(3 * meta.bodies.length)
      const bodyQuat = new Float64Array(4 * meta.bodies.length)
      const geomPos = new Float64Array(3 * n)
      const geomMat = new Float64Array(9 * n)
      const { bodies, geoms } = mappings[player]
      const x = d.xpos,
        q = d.xquat,
        p = d.geom_xpos,
        R = d.geom_xmat
      for (const [dst, src] of bodies) {
        bodyPos.set(x.subarray(3 * src, 3 * src + 3), 3 * dst)
        bodyQuat.set(q.subarray(4 * src, 4 * src + 4), 4 * dst)
      }
      for (const [dst, src] of geoms) {
        geomPos.set(p.subarray(3 * src, 3 * src + 3), 3 * dst)
        geomMat.set(R.subarray(9 * src, 9 * src + 9), 9 * dst)
      }
      return { bodyPos, bodyQuat, geomPos, geomMat }
    }
    return () => ({
      time: d.time,
      ...read(0),
      opponent: currentDrill === 'rally' ? read(1) : undefined,
      drill: currentDrill,
    })
  }
  function close() {
    releaseFeet()
    torque.delete()
    probe.delete()
    d.delete()
    m.delete()
  }
  return {
    snapshot,
    reset,
    run,
    d,
    m,
    plan,
    kinematics,
    step,
    feed,
    steps,
    smash,
    fly,
    close,
    motions,
    center,
    axis,
    target,
    goal,
    vel,
    acc,
  }
}
