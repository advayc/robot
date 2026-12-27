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

const stance = [0, 0, -0.458, 0.22, 0.06, 0.916, -0.458, -0.22, -0.458, -0.22, -0.06, 0.916, -0.458, 0.22]
const ZERO = { pitch: 0, yaw: 0, power: 0 }
const smooth = (t) => {
  t = clamp(t, 0, 1)
  return t * t * t * (10 + t * (6 * t - 15))
}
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
export function predictImpact(position, incoming, outgoing, policy = ZERO) {
  const delta = difference(outgoing, incoming)
  const impulse = norm(delta)
  const n = delta.map((v) => v / impulse)
  const base = [
    Math.atan2(n[0], n[1]),
    Math.atan2(n[2], Math.hypot(n[0], n[1])),
    dot(n, incoming) + impulse / 1.49,
  ]
  let h = [...position, ...incoming, ...outgoing].map((x, i) => (x - impact.center[i]) / impact.scale[i])
  for (const { weights, bias } of impact.layers)
    h = weights.map((w, i) => {
      const y = dot(w, h) + bias[i]
      return weights.length === 3 ? y : Math.tanh(y)
    })
  const action = h.map((x, i) => base[i] + x * impact.unit[i])
  return [
    clamp(action[0] + policy.yaw, -0.65, 0.65),
    clamp(action[1] + policy.pitch, -0.1, 1.32),
    clamp(action[2] + policy.power, 1, 6.8),
  ]
}

/** @param {Partial<Record<import('./contract').Drill, import('./contract').Policy>>} [presets] */
export function createRally(engine, xml, presets = calibration.settings) {
  const m = engine.MjModel.from_xml_string(xml)
  // Each side has two planar support axes and 29 torque motors. The last
  // six velocities are exclusively the free shuttle's translation and spin.
  if (m.nu !== 62 || m.nv !== 68 || m.nq !== 69 || m.opt.timestep !== dt)
    throw Error('Unexpected rally model')
  const d = new engine.MjData(m)
  const probe = new engine.MjData(m)
  const id = (kind, name) => engine.mj_name2id(m, kind, name)
  const shuttle = id(1, 'sports_shuttle')
  const faces = [0, 1].map((i) => id(5, 'racket_face' + i))
  const torque = new engine.DoubleBuffer(m.nv)
  const acceleration = new Array(m.nv).fill(0)
  const motions = []
  const vel = new Float64Array(62)
  const acc = new Float64Array(62)
  const goal = new Float64Array(62)
  const zero = new Array(17).fill(0)
  const center = (data, i = 0) => Array.from(data.geom_xpos.subarray(3 * faces[i], 3 * faces[i] + 3))
  const axis = (data, i = 0) => [0, 3, 6].map((j) => data.geom_xmat[9 * faces[i] + j])
  function kinematics(q) {
    probe.qpos.set(q, 14)
    engine.mj_forward(m, probe)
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
  function plan(intercept, [yaw, pitch, speed]) {
    const n = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)]
    const target = [...intercept.map((p, i) => p - 0.021 * n[i]), ...n]
    const q = [...strike]
    if (intercept[0] < 0.05) q.splice(10, 7, ...backhand)
    else if (intercept[2] > 1.36) q.splice(10, 7, ...overhead)
    for (let j = 0; j < 8; j++) {
      const x = kinematics(q)
      const err = x.map((v, i) => target[i] - v)
      if (norm(err) < 1e-5) break
      const dq = solve(jacobian(q, x, 10), err)
      for (let i = 10; i < 17; i++)
        q[i] = clamp(q[i] + dq[i - 10], m.jnt_range[28 + i * 2] + 0.1, m.jnt_range[28 + i * 2 + 1] - 0.1)
    }
    const x = kinematics(q)
    const J = jacobian(q, x, 0).slice(0, 3)
    const residual = n.map((v, i) => v * speed - rate.reduce((s, r, j) => s + r * J[i][j], 0))
    const v = [
      ...rate,
      ...solve(
        J.map((r) => r.slice(10)),
        residual,
        0.002,
      ),
    ].map((x) => clamp(x, -16, 16))
    const reach = (amount) =>
      q.map((p, i) =>
        clamp(p + v[i] * amount, m.jnt_range[28 + 2 * i] + 0.015, m.jnt_range[28 + 2 * i + 1] - 0.015),
      )
    return {
      q,
      v,
      keys: [
        [-0.46, guard, zero],
        [-0.175, reach(-0.1), zero],
        [0, q, v],
        [0.17, reach(0.093), zero],
        [0.67, guard, zero],
      ],
    }
  }
  const jp = new engine.DoubleBuffer(3 * m.nv)
  const jr = new engine.DoubleBuffer(3 * m.nv)
  const ankles = ['left', 'right'].map((side) => id(1, side + '_ankle_roll_link0'))
  probe.qpos.set(stance)
  engine.mj_forward(m, probe)
  const soles = ankles.map((b) => ({
    pos: xyz(probe.xpos, 3 * b),
    R: Array.from(probe.xmat.subarray(9 * b, 9 * b + 9)),
  }))
  // Two force-limited planar axes support the G1. The stance leg's six
  // motors follow a planted foot target until the other foot comes down.
  function leg(q, i, offset) {
    const b = ankles[i],
      start = 2 + 6 * i
    const { pos, R } = soles[i]
    for (let k = 0; k < 5; k++) {
      probe.qpos.set(q)
      engine.mj_forward(m, probe)
      const err = pos.map((x, j) => x + offset[j] - probe.xpos[3 * b + j])
      for (let a = 0; a < 3; a++) {
        const y = (a + 1) % 3,
          z = (a + 2) % 3
        let w = 0
        for (let j = 0; j < 3; j++)
          w += probe.xmat[9 * b + 3 * y + j] * R[3 * z + j] - probe.xmat[9 * b + 3 * z + j] * R[3 * y + j]
        err.push(0.5 * w)
      }
      if (norm(err) < 1e-5) break
      engine.mj_jacBody(m, probe, jp, jr, b)
      const J = err.map((_, j) => {
        const a = (j % 3) * m.nv + start
        return Array.from((j < 3 ? jp : jr).GetView().subarray(a, a + 6))
      })
      const dq = solve(J, err, 0.00001)
      for (let a = 0; a < 6; a++) {
        const j = start + a
        q[j] = clamp(q[j] + dq[a], m.jnt_range[2 * j], m.jnt_range[2 * j + 1])
      }
    }
  }
  function steps(from, to, t0, t1) {
    const delta = difference(to, from),
      duration = t1 - t0
    const strides = Math.ceil(norm(delta) / 0.18) || 1
    const count = Math.max(10, Math.ceil(duration / 0.018))
    const keys = []
    for (let i = 0; i <= count; i++) {
      const s = i / count,
        b = smooth(s)
      const q = stance.slice()
      for (let j = 0; j < 2; j++) q[j] = from[j] + delta[j] * b
      for (let foot = 0; foot < 2; foot++) {
        const second = delta[0] > 0 ? 1 - foot : foot
        const cycle = Math.min(strides - 1, Math.floor(s * strides))
        const f = clamp((s * strides - cycle - (second ? 0.365 : 0)) / 0.635, 0, 1)
        const advance =
          smooth(cycle / strides) + (smooth((cycle + 1) / strides) - smooth(cycle / strides)) * smooth(f)
        const offset = delta.map((x, j) => from[j] + x * advance)
        offset.push(Math.min(0.035, (norm(delta) * 0.25) / strides) * Math.sin(Math.PI * f) ** 2)
        leg(q, foot, offset)
      }
      keys.push([t0 + s * duration, q, new Array(14).fill(0)])
    }
    for (let i = 1; i < count; i++) {
      keys[i][2] = difference(keys[i + 1][1], keys[i - 1][1]).map((x) => (x * count) / (2 * duration))
    }
    probe.qpos.set(stance)
    return keys
  }
  function target(player, time) {
    const base = 31 * player
    const path = motions[player]?.path
    if (path && time < path.at(-1)[0] && time >= path[0][0]) spline(path, time, base)
    else {
      goal.set(path ? path[time < path[0][0] ? 0 : path.length - 1][1] : stance, base)
      vel.fill(0, base, base + 14)
      acc.fill(0, base, base + 14)
    }
    const start = base + 14
    const { keys, hit } = motions[player] ?? {}
    const t = time - hit
    if (!keys || t < keys[0][0] || t >= keys.at(-1)[0]) {
      goal.set(guard, start)
      vel.fill(0, start, start + 17)
      acc.fill(0, start, start + 17)
      return
    }
    spline(keys, t, start)
  }
  function spline(keys, t, start) {
    let k = 0
    while (t >= keys[k + 1][0]) k++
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
  function control() {
    target(0, d.time)
    target(1, d.time)
    const q = d.qpos,
      v = d.qvel
    for (let i = 0; i < 62; i++)
      acceleration[i] = acc[i] + 180 * (vel[i] - v[i]) + 8100 * (goal[i] - q[i])
    engine.mj_mulM(m, d, torque, acceleration)
    const tau = torque.GetView(),
      bias = d.qfrc_bias,
      ctrl = d.ctrl
    for (let i = 0; i < 62; i++) ctrl[i] = tau[i] + bias[i]
  }
  function drag() {
    const v = d.qvel,
      p = d.xmat,
      j = 9 * shuttle,
      a = d.xfrc_applied,
      off = 6 * shuttle
    const speed = Math.hypot(v[62], v[63], v[64])
    const c = -0.001 * speed
    for (let i = 0; i < 3; i++) {
      const ix = (i + 1) % 3,
        iy = (i + 2) % 3
      a[off + i] = c * v[62 + i]
      const omega = p[j + i * 3] * v[65] + p[j + i * 3 + 1] * v[66]
      a[off + 3 + i] =
        0.045 * c * (p[j + 3 * ix + 2] * v[62 + iy] - p[j + 3 * iy + 2] * v[62 + ix]) -
        0.000002 * (omega + p[j + 3 * i + 2] * v[67]) -
        0.0000125 * speed * omega
    }
  }
  function step() {
    control()
    drag()
    engine.mj_step(m, d)
  }
  function feed(pos, v) {
    engine.mj_resetData(m, d)
    motions.length = 0
    d.qpos.set(stance, 0)
    d.qpos.set(stance, 31)
    d.qpos.set(guard, 14)
    d.qpos.set(guard, 45)
    d.qpos.set(pos, 62)
    const n = v.map((x) => -x / norm(v)),
      w = Math.sqrt(0.5 * (1 + n[2]))
    d.qpos.set([w, -n[1] / (2 * w), n[0] / (2 * w), 0], 65)
    d.qvel.set(v, 62)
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
    const p = xyz(d.qpos, 62),
      v = xyz(d.qvel, 62)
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
    const reach =
      stroke === 'clear'
        ? [0.34, 0.16]
        : stroke === 'smash'
          ? [0.29, 0.2]
          : stroke === 'backhand'
            ? [-0.19, 0.44]
            : p[2] > 1.36
              ? [0.29, 0.195]
              : [0.635, 0.31]
    const offset = [p[0] + 0.135 - reach[0], p[1] + 0.96 - reach[1]]
    const travel = hit - d.time
    const current = Array.from(d.qpos.slice(31 * player, 31 * player + 2))
    if (initial) {
      current[0] = offset[0] + (stroke === 'serve' ? 0 : 0.095)
      current[1] = offset[1] - (stroke === 'serve' ? 0 : 0.055)
      d.qpos.set(current, 31 * player)
    }
    const dist = norm(difference(offset, current))
    const reachLimit = Math.max(0.001, (travel - 0.16) * 0.84)
    const destination = offset.map(
      (x, j) => current[j] + (x - current[j]) * Math.min(1, reachLimit / Math.max(0.0001, dist)),
    )
    const rel = [p[0] - destination[0], p[1] - destination[1], p[2]]
    if (dist > reachLimit + 0.14 || travel < 0.35) return false
    const v = aim(p, local(target, side), t)
    const action = predictImpact(rel, incoming, v, player === 0 ? policy : undefined)
    const motion = plan(rel, action)
    if (initial && stroke !== 'serve') motion.keys[0][0] = -0.645
    if (stroke === 'smash') {
      motion.keys[3][0] = 0.108
      motion.keys[3][1] = motion.q.map((x, j) => x + (motion.keys[3][1][j] - x) * 0.63)
    }
    const path = steps(current, destination, d.time, hit - 0.09)
    motions[player] = { ...motion, hit, path, stroke, action, target, v }
    return true
  }
  const feeds = {
    // Contact height, depth from the net, incoming velocity, flight duration.
    rally: [1.015, 1.8, [0, 0, -3.55], 0.97],
    serve: [1.015, 2.095, [0, 0, -3.55], 1.086],
    drive: [1.335, 1.47, [0.15, -3.74, -2.94], 0.946],
    lift: [0.82, 1.16, [0.2, -2.62, -4.1], 1.38],
    backhand: [1.13, 1.38, [-0.49, -2.91, -3.98], 1.07],
    clear: [1.465, 1.16, [0.04, -3.42, -4.63], 1.51],
    drop: [1.594, 1.08, [0.12, -2.41, -3.61], 0.85],
    smash: [1.688, 0.49, [0.02, -3.1, -3.4], 0.55],
    net: [0.94, 0.63, [-0.03, -2.32, -4.11], 0.96],
  }
  // Browser training starts at the shipped calibration. Reset removes
  // only the user's adjustments. The all-drill evaluation passes no presets.
  function commands(drill, policy = ZERO) {
    const base = presets[drill] ?? ZERO
    return {
      yaw: base.yaw + policy.yaw,
      pitch: base.pitch + policy.pitch,
      power: base.power + policy.power,
    }
  }
  function reset({ drill = 'rally', seed = 1, policy } = {}) {
    if (!DRILLS.includes(drill)) throw Error('Unknown badminton drill')
    currentDrill = drill
    rng = seed >>> 0
    const [h, depth, entry, t] = feeds[drill]
    const serve = drill === 'rally' || drill === 'serve'
    const x = drill === 'backhand' ? -0.06 : drill === 'serve' ? 0.975 : 0.5
    const contact = [
      x + jitter(0.06),
      1 - depth + jitter(0.049),
      h + jitter(drill === 'smash' || drill === 'clear' ? 0.015 : 0.032),
    ]
    const v = entry.map((x) => (x === 0 ? x : x + jitter(0.12)))
    const duration = serve ? 0.375 : 0.67
    const start = fly(contact, v, -duration)
    feed(start.p, start.v)
    const target = drill === 'rally' ? [0.48 + jitter(0.06), 2.58, 1.13] : [...TARGETS[drill], 0.021]
    mount(0, contact, v, duration, serve ? 'serve' : drill, target, t, commands(drill, policy), true)
    if (drill !== 'rally') {
      const parked = stance.slice()
      parked[0] = -2.46
      motions[1] = { path: [[0, parked]] }
      d.qpos.set(parked, 31)
    }
    if (serve) motions[0].keys[0][0] = -duration
    engine.mj_forward(m, d)
  }
  function receive(player, prior, policy) {
    const last = motions[1 - player]?.stroke
    const attacking = prior >= 5 && random() < Math.min(0.8, (prior - 4) * 0.11)
    const desired =
      last === 'lift'
        ? 1.517 + jitter(0.028)
        : random() < 0.45
          ? 1.042 + jitter(0.056)
          : 1.203 + jitter(0.067)
    const sample = intercept(desired)
    if (!sample) return
    const { p, v, t } = sample
    const side = 1 - 2 * player
    if ((p[1] - 1) * side >= -0.1) return
    const stroke = p[2] > 1.38 ? (attacking ? 'drive' : 'drop') : p[2] < 1.13 ? 'lift' : 'drive'
    const width = attacking ? (0.98 + jitter(0.23)) * (random() < 0.5 ? 1 : -1) : jitter(0.115)
    const target = local([0.5 + width, 2.6 + jitter(0.135), stroke === 'lift' ? 1.525 : 1.15], side)
    const flight = (stroke === 'lift' ? 1.13 : stroke === 'drop' ? 0.77 : 0.836) + jitter(0.04)
    mount(player, p, v, t, stroke, target, flight, policy)
  }
  function* run(options = {}, hz = 60) {
    const { drill = 'rally', policy } = options
    reset(options)
    const contacts = [],
      clearances = []
    const state = { contacts, clearances, landing: null, winner: null, reason: '', netHit: false }
    let active = null,
      end = Infinity,
      lastCrossing = -1
    let prev = xyz(d.qpos, 62),
      lastTime = 0
    for (let i = 1; i <= 48000; i++) {
      step()
      const p = xyz(d.qpos, 62)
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
            state.landing = p
            const inside = Math.abs(p[0] - 0.5) <= 2.59 && Math.abs(p[1] - 1) <= 6.7
            const last = contacts.at(-1)?.player ?? 0
            const cleared = lastCrossing === contacts.length - 1 && contacts.length > 0
            const service = drill !== 'serve' || (p[0] <= 0.5 && p[1] >= 2.98)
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
          if (!active) {
            active = {
              player,
              time: d.time,
              position: p,
              stroke: motions[player]?.stroke ?? 'block',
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
      if (active && d.time - active.time >= 0.009) {
        active.exitVelocity = xyz(d.qvel, 62)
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
      if (d.time >= lastTime + 1 / hz - dt * 0.5) {
        yield state
        lastTime += 1 / hz
      }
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
    jp.delete()
    jr.delete()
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
