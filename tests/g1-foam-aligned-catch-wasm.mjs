import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
const engine = await load()
const phys = readFileSync('reports/g1-foam-wrist-alignment-physics.xml')
const native = JSON.parse(readFileSync('reports/g1-foam-wrist-alignment-heldout.json', 'utf8'))
const spec = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8'))
assert.equal(createHash('sha256').update(phys).digest('hex'), native.derivedModelSha256)
const m = engine.MjModel.from_xml_string(phys.toString()),
  d = new engine.MjData(m)
const id = (kind, name) => {
  const j = engine.mj_name2id(m, kind, name)
  assert.ok(j >= 0, name)
  return j
}
const ball = id(5, 'sports_ball'),
  floor = id(5, 'floor'),
  hand = ['left', 'right'].map((s) => id(5, s + '_rubber_hand_contact')),
  wrist = ['left', 'right'].map((s) => id(1, s + '_wrist_yaw_link')),
  q = m.jnt_qposadr[id(3, 'sports_ball_free')],
  v = m.jnt_dofadr[id(3, 'sports_ball_free')],
  feet = [...spec.footGroups.left, ...spec.footGroups.right].map((n) => id(5, n))
const act = Object.fromEntries(spec.actuatorNames.map((n) => [n, id(19, n)]))
assert.equal(m.nq, 43)
assert.equal(m.nv, 41)
assert.equal(m.nu, 29)
assert.equal(m.neq, 0)
assert.equal(m.opt.timestep, 0.002)
assert.equal(m.geom_size[3 * ball], 0.0889)
assert.equal(m.body_mass[m.geom_bodyid[ball]], 0.14)
assert.deepEqual(Array.from(m.opt.gravity), [0, 0, -9.81])
for (let i = 0; i < 29; i++) {
  assert.equal(act[spec.actuatorNames[i]], i)
  assert.equal(m.actuator_gainprm[i * 10], spec.kp[i])
  assert.ok(m.actuator_forcelimited[i])
}
function contacts() {
  const h = new Set(),
    p = new Set(),
    other = new Set(),
    allowed = new Set()
  let f = false
  const c = d.contact
  try {
    for (let i = 0; i < d.ncon; i++) {
      const k = c.get(i),
        a = k.geom1,
        b = k.geom2
      if (a === ball || b === ball) {
        const g = a === ball ? b : a
        if (hand.includes(g)) h.add(g)
        else if (g === floor) f = true
        else if (wrist.includes(m.geom_bodyid[g]) && (g === 29 || g === 37)) allowed.add(g)
        else other.add(g)
      }
      if (a === floor || b === floor) {
        const g = a === floor ? b : a
        if (feet.includes(g)) p.add(g)
      }
      k.delete()
    }
  } finally {
    c.delete()
  }
  return { h: h.size, p: p.size, f, other: [...other], allowed: [...allowed] }
}
// Symmetric Jacobi diagonalization of JJ^T. Applying the same .04
// singular-value rcond as numpy.linalg.lstsq drops near-null dimensions.
function solve3(A, b) {
  const a = A.map((r) => r.slice()),
    v = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]
  for (let iter = 0; iter < 40; iter++) {
    let p = 0,
      q = 1
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++)
        if (Math.abs(a[i][j]) > Math.abs(a[p][q])) {
          p = i
          q = j
        }
    if (Math.abs(a[p][q]) < 1e-16) break
    const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]),
      c = Math.cos(theta),
      s = Math.sin(theta)
    const aa = a[p][p],
      bb = a[q][q],
      ab = a[p][q]
    for (let k = 0; k < 3; k++)
      if (k !== p && k !== q) {
        const x = a[k][p],
          y = a[k][q]
        a[k][p] = a[p][k] = c * x - s * y
        a[k][q] = a[q][k] = s * x + c * y
      }
    a[p][p] = c * c * aa - 2 * c * s * ab + s * s * bb
    a[q][q] = s * s * aa + 2 * c * s * ab + c * c * bb
    a[p][q] = a[q][p] = 0
    for (let k = 0; k < 3; k++) {
      const x = v[k][p],
        y = v[k][q]
      v[k][p] = c * x - s * y
      v[k][q] = s * x + c * y
    }
  }
  const eig = a.map((r, i) => r[i]),
    cut = Math.max(...eig) * 0.04 ** 2
  const out = [0, 0, 0]
  for (let i = 0; i < 3; i++)
    if (eig[i] > cut) {
      const projection = v.reduce((acc, row, k) => acc + row[i] * b[k], 0) / eig[i]
      for (let k = 0; k < 3; k++) out[k] += v[k][i] * projection
    }
  return out
}
const tilt = () => 2 * Math.asin(Math.min(1, Math.hypot(d.qpos[4], d.qpos[5])))
function ready() {
  engine.mj_resetDataKeyframe(m, d, 0)
  d.qpos.set([3, 0, 0.0889], q)
  d.ctrl.set(spec.home)
  for (let i = 0; i < 1500; i++) engine.mj_step(m, d)
  const target = Float64Array.from(spec.home)
  const [p, e, roll, wr, hip] = native.nominal.params
  for (const [side, sign] of [
    ['left', 1],
    ['right', -1],
  ])
    for (const [n, value] of [
      ['shoulder_pitch', p],
      ['elbow', e],
      ['shoulder_roll', sign * roll],
      ['shoulder_yaw', 0],
      ['wrist_roll', sign * wr],
      ['wrist_pitch', 0],
      ['wrist_yaw', 0],
      ['hip_pitch', -hip],
      ['knee', 2 * hip],
      ['ankle_pitch', -hip],
    ])
      target[act[side + '_' + n + '_joint']] = value
  const old = Float64Array.from(d.ctrl)
  for (let i = 1; i <= 1500; i++) {
    const t = Math.min(1, i / 1000),
      b = t ** 3 * (10 + t * (-15 + 6 * t))
    for (let j = 0; j < 29; j++) d.ctrl[j] = old[j] + (target[j] - old[j]) * b
    engine.mj_step(m, d)
  }
  assert.ok(d.qpos[2] > 0.72 && tilt() < 0.15 && contacts().p === 8)
  return target
}
function trial(ref) {
  const target = ready()
  d.qpos.set(ref.initialBall, q)
  d.qpos.set([1, 0, 0, 0], q + 3)
  d.qvel.fill(0, v, v + 6)
  engine.mj_forward(m, d)
  const init = contacts()
  assert.ok(init.h === 0 && !init.f && init.other.length === 0 && init.allowed.length === 0)
  const start = Array.from(d.qpos.slice(q, q + 3))
  const delta = [(start[0] - native.nominal.initialBall[0]) * 1.3, start[1] * 1.3, 0]
  const correction = new Float64Array(29)
  for (const [index, side] of ['left', 'right'].entries()) {
    const jp = new engine.DoubleBuffer(3 * m.nv),
      jr = new engine.DoubleBuffer(3 * m.nv)
    try {
      engine.mj_jacGeom(m, d, jp, jr, hand[index])
      const x = jp.GetView()
      const aids = ['shoulder_pitch', 'shoulder_roll', 'elbow', 'wrist_pitch'].map(
        (n) => act[side + '_' + n + '_joint'],
      )
      const dofs = aids.map((a) => m.jnt_dofadr[m.actuator_trnid[2 * a]])
      const J = [0, 1, 2].map((k) => dofs.map((j) => x[k * m.nv + j]))
      const gram = J.map((a) => J.map((b) => a.reduce((z, v, i) => z + v * b[i], 0)))
      const sol = solve3(gram, delta)
      for (let i = 0; i < aids.length; i++)
        correction[aids[i]] = Math.max(
          -0.035,
          Math.min(
            0.035,
            J.reduce((s, r, k) => s + r[i] * sol[k], 0),
          ),
        )
    } finally {
      jp.delete()
      jr.delete()
    }
  }
  const correctionDiff = Math.max(
    ...correction.map((v, i) => Math.abs(v - ref.actuatorCorrectionRads[i])),
  )
  assert.ok(correctionDiff < 1e-6, 'native/WASM Jacobian correction parity ' + correctionDiff)
  let longest = 0,
    run = 0,
    first = null,
    both = 0,
    floorTicks = 0,
    other = new Set(),
    allowed = new Set(),
    peak = 0,
    minHeight = 2,
    force = 0
  for (let i = 0; i < 1500; i++) {
    let w = Math.min(1, ((i + 1) * 0.002) / 0.04)
    w = w * w * (3 - 2 * w)
    for (let j = 0; j < 29; j++) {
      d.ctrl[j] = target[j] + correction[j] * w
      assert.ok(
        d.ctrl[j] >= m.actuator_ctrlrange[2 * j] - 1e-10 &&
          d.ctrl[j] <= m.actuator_ctrlrange[2 * j + 1] + 1e-10,
      )
    }
    engine.mj_step(m, d)
    const c = contacts()
    floorTicks += Number(c.f)
    for (const o of c.other) other.add(o)
    for (const g of c.allowed) allowed.add(g)
    if (c.h && first === null) first = (i + 1) * 0.002
    if (c.h === 2) {
      run++
      both++
      longest = Math.max(longest, run)
    } else run = 0
    peak = Math.max(peak, tilt())
    minHeight = Math.min(minHeight, d.qpos[2])
    for (let j = 0; j < 29; j++)
      force = Math.max(
        force,
        Math.abs(d.actuator_force[j]) /
          Math.max(Math.abs(m.actuator_forcerange[2 * j]), Math.abs(m.actuator_forcerange[2 * j + 1])),
      )
  }
  const c = contacts(),
    end = Array.from(d.qpos.slice(q, q + 3)),
    speed = Math.hypot(...d.qvel.slice(v, v + 3)),
    rootSpeed = Math.hypot(d.qvel[0], d.qvel[1])
  const passed =
    first !== null &&
    first > 0 &&
    longest >= 500 &&
    c.h === 2 &&
    c.p === 8 &&
    floorTicks === 0 &&
    other.size === 0 &&
    end[2] > 0.5 &&
    speed < 0.08 &&
    minHeight > 0.72 &&
    peak < 0.18 &&
    force <= 1.000001 &&
    rootSpeed < 0.02
  const result = {
    passed,
    firstHandContactS: first,
    longestBothContactS: longest * 0.002,
    bothContactTicks: both,
    finalHands: c.h,
    finalPads: c.p,
    floorTicks,
    nonHandContactGeoms: [...other],
    allowedWristGeoms: [...allowed],
    ballEnd: end,
    ballFinalSpeedMps: speed,
    minPelvisM: minHeight,
    peakTiltRad: peak,
    maxForceRatio: force,
    finalRootSpeedMps: rootSpeed,
    correctionDiff,
    actuatorCorrectionRads: Array.from(correction),
  }
  assert.ok(passed === ref.passed, JSON.stringify(result))
  assert.ok(Math.hypot(...end.map((x, i) => x - ref.ballEnd[i])) < 0.002)
  assert.ok(Math.abs(longest * 0.002 - ref.longestBothContactS) < 0.2)
  return result
}
try {
  const rows = [native.nominal, ...native.heldOut].map((r, i) => {
    const result = trial(r)
    console.log(i, result.passed, result.longestBothContactS, result.correctionDiff)
    return result
  })
  const report = {
    sourcePhysicsSha256: native.derivedModelSha256,
    scope:
      'Actual independent 2ms MuJoCo WASM, same explicit release scenario initial coordinates, measured simulated ball offset, actual Jacobian, no replay or state writes after release',
    nominal: rows[0],
    heldOut: rows.slice(1),
    passed: rows.every((r) => r.passed),
  }
  writeFileSync('reports/g1-foam-wrist-alignment-wasm.json', JSON.stringify(report, null, 2) + '\n')
  assert.ok(report.passed)
} finally {
  d.delete()
  m.delete()
}
