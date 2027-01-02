/** True MuJoCo WASM + exact ONNX external actor replay of all native grip cases.
 * Initial state is the measured cold physical hand preparation; no state
 * edits after reset, no prerecorded body trajectories or geometric scoring. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { loadRacket, angle as rotationAngle, sub as diff, norm, clamp, smooth } from './g1-racket.mjs'
const [dir, actorPath] = process.argv.slice(2)
if (!dir || !actorPath)
  throw new Error('Usage: node scripts/verify_free_racket_grip_wasm.mjs <report-dir> <exact-actor.onnx>')
const native = JSON.parse(await readFile(dir + '/free-racket-grip-native.json', 'utf8'))
const replay = await loadRacket(dir, 'free-racket-grip', actorPath, { nq: 57, nv: 55, timestep: 0.005 })
const {
  p,
  m,
  d,
  engine,
  id,
  act,
  infer,
  setTargets,
  names,
  hand,
  racketGeoms,
  handle,
  floor,
  pose,
  peakForce,
  close,
} = replay
const forceBuffer = new engine.DoubleBuffer(6)
const fingers = Object.fromEntries(p.fingerNames.map((n) => [n, id(19, n)])),
  fq = Object.fromEntries(p.rightFingerNames.map((n) => [n, m.jnt_qposadr[id(3, n)]]))
assert.equal(Object.keys(fingers).length, 14)
assert.ok(!Object.values(fingers).some((i) => act.includes(i)))
const arm = ['left', 'right'].map((s) =>
  [
    'shoulder_pitch',
    'shoulder_roll',
    'shoulder_yaw',
    'elbow',
    'wrist_roll',
    'wrist_pitch',
    'wrist_yaw',
  ].map((n) => p.actorJointNames.indexOf(s + '_' + n + '_joint')),
)
assert.ok(arm.flat().every((i) => i >= 0))
const footGeoms = ['left', 'right'].map(
  (s) => new Set(Array.from({ length: 7 }, (_, i) => id(5, s + '_foot' + (i + 1) + '_collision'))),
)
function contacts() {
  const groups = new Set(),
    feet = [false, false],
    deep = [],
    seen = []
  let floorContact = false,
    nonhand = false,
    force = 0
  const c = d.contact
  try {
    for (let i = 0; i < d.ncon; i++) {
      const ct = c.get(i),
        a = ct.geom1,
        b = ct.geom2,
        dist = ct.dist
      ct.delete()
      if (dist > 0) continue
      if (a === floor || b === floor) {
        for (let j = 0; j < 2; j++) if (footGeoms[j].has(a) || footGeoms[j].has(b)) feet[j] = true
      }
      if (!racketGeoms.has(a) && !racketGeoms.has(b)) continue
      if (dist < -0.0015) deep.push([names[a], names[b], dist])
      if (a === floor || b === floor) floorContact = true
      if ((a === handle || b === handle) && (hand.has(a) || hand.has(b))) {
        const n = names[hand.has(a) ? a : b]
        seen.push(n)
        groups.add(
          n.includes('palm')
            ? 'palm'
            : n.includes('thumb')
              ? 'thumb'
              : n.includes('index')
                ? 'index'
                : 'middle',
        )
        engine.mj_contactForce(m, d, i, forceBuffer)
        force = Math.max(force, norm(Array.from(forceBuffer.GetView().slice(0, 3))))
      } else if (!hand.has(a) && !hand.has(b)) nonhand = true
    }
  } finally {
    c.delete()
  }
  return { groups: [...groups].sort(), feet, deep, seen, floorContact, nonhand, force }
}
async function control(c, mode, t, phase, prior) {
  const cmd = t >= 2.5 && t < 5.5 ? c.command : [0, 0, 0]
  phase = (phase + 0.02 / 0.6) % 1
  const gp = norm(cmd) < 0.1 ? [0, 0] : [Math.sin(2 * Math.PI * phase), Math.cos(2 * Math.PI * phase)]
  const { raw } = await infer(prior, cmd, gp)
  const gain = 1 - smooth((t - 0.8) / 1.3)
  for (let s = 0; s < 2; s++)
    for (let j = 0; j < 7; j++) {
      const i = arm[s][j],
        target = p.armTarget[s][j]
      const corr = Math.fround(
        clamp(
          (target - Math.fround(p.defaultJointPos[i])) / Math.fround(p.actionScale[i]) - raw[i],
          -2,
          2,
        ) * gain,
      )
      raw[i] = Math.fround(raw[i] + corr)
    }
  setTargets(raw)
  const f = smooth(t / 0.1)
  for (const [name, i] of Object.entries(fingers))
    d.ctrl[i] = (1 - f) * c.fingerInitial[name] + f * c.fingerTargets[mode][name]
  return { phase, prior: raw }
}
function warn() {
  const w = d.warning
  let bad = false
  for (let i = 0; i < w.size(); i++) {
    const x = w.get(i)
    if (x.number > 0) bad = true
  }
  return bad
}
async function run(c, mode) {
  engine.mj_resetData(m, d)
  d.qpos.set(c.initial.qpos)
  d.qvel.set(c.initial.qvel)
  d.ctrl.set(c.initial.ctrl)
  engine.mj_forward(m, d)
  const init = contacts()
  if (init.deep.length)
    return {
      qualifiedMovingGrip: false,
      projectionM: 0,
      result: { qualified: false, initialDeepOverlap: init.deep, failure: 'deep initial overlap' },
    }
  let phase = c.initial.phase,
    prior = Float32Array.from(c.initial.prior)
  const [rel0, R0] = pose(),
    qs = Object.fromEntries(Object.entries(fq).map(([n, i]) => [n, d.qpos[i]])),
    root0 = Array.from(d.qpos.slice(0, 3))
  let floorContact = false,
    nonhandContact = false,
    steady = null,
    steadyR = null,
    steadyDrift = 0,
    steadyAngle = 0,
    longest = 0,
    continuous = 0,
    peak = 0,
    motor = 0,
    fingerMotion = 0,
    minRoot = d.qpos[2],
    orientation = 0,
    tilt = 0,
    valid = true,
    drift = 0,
    angle = 0,
    oldFeet = [false, false],
    swings = [0, 0],
    support = 0,
    moveStart = null,
    moveEnd = null,
    seen = {},
    finalGroups = []
  for (let tick = 0; tick < 1400; tick++) {
    const t = tick * 0.005
    if (tick % 4 === 0) {
      const r = await control(c, mode, t, phase, prior)
      phase = r.phase
      prior = r.prior
    }
    engine.mj_step(m, d)
    if (t >= 2.5 && moveStart === null) moveStart = Array.from(d.qpos.slice(0, 3))
    if (t >= 5.5 && moveEnd === null) moveEnd = Array.from(d.qpos.slice(0, 3))
    const contact = contacts()
    floorContact ||= contact.floorContact
    nonhandContact ||= contact.nonhand
    peak = Math.max(peak, contact.force)
    finalGroups = contact.groups
    for (const n of contact.seen) seen[n] = (seen[n] || 0) + 1
    if (t >= 2.5 && t < 5.5) {
      support += Number(contact.feet.some(Boolean))
      for (let j = 0; j < 2; j++) if (oldFeet[j] && !contact.feet[j] && contact.feet[1 - j]) swings[j]++
    }
    oldFeet = contact.feet
    const [rel, R] = pose(),
      driftNow = norm(diff(rel, rel0)),
      angleNow = rotationAngle(R0, R)
    drift = Math.max(drift, driftNow)
    angle = Math.max(angle, angleNow)
    if (t >= 0.5) {
      if (steady === null) {
        steady = rel.slice()
        steadyR = R.slice()
      }
      const sd = norm(diff(rel, steady)),
        sa = rotationAngle(steadyR, R)
      steadyDrift = Math.max(steadyDrift, sd)
      steadyAngle = Math.max(steadyAngle, sa)
      if (
        contact.groups.length >= 2 &&
        (contact.groups.includes('thumb') || contact.groups.includes('palm')) &&
        !floorContact &&
        !nonhandContact &&
        sd <= 0.035 &&
        sa <= 0.35 &&
        driftNow <= 0.12
      ) {
        continuous++
        longest = Math.max(longest, continuous)
      } else continuous = 0
    }
    for (const [n, i] of Object.entries(fq))
      fingerMotion = Math.max(fingerMotion, Math.abs(d.qpos[i] - qs[n]))
    minRoot = Math.min(minRoot, d.qpos[2])
    orientation = Math.max(orientation, 2 * Math.acos(Math.min(1, Math.abs(d.qpos[3]))))
    tilt = Math.max(tilt, 2 * Math.asin(Math.min(1, Math.hypot(d.qpos[4], d.qpos[5]))))
    motor = peakForce(motor)
    if (d.qpos[2] < 0.45 || !Array.from(d.qpos).every(Number.isFinite)) {
      valid = false
      break
    }
    if (floorContact || driftNow > 0.2) break
  }
  valid = valid && !warn()
  const recovered =
    valid &&
    d.qpos[2] > 0.72 &&
    norm(Array.from(d.qvel.slice(0, 3))) < 0.2 &&
    motor <= 1.000001 &&
    orientation < 0.25
  const physicalHold =
    valid &&
    recovered &&
    !floorContact &&
    !nonhandContact &&
    longest * 0.005 >= 4.5 &&
    continuous * 0.005 >= 0.5 &&
    steadyDrift <= 0.035 &&
    steadyAngle <= 0.35
  const qualified = physicalHold && fingerMotion > 0.05
  const movement = moveStart && moveEnd ? diff(moveEnd, moveStart) : null,
    cmd = c.command,
    speed = Math.hypot(cmd[0], cmd[1]),
    projection = movement ? (movement[0] * cmd[0] + movement[1] * cmd[1]) / speed : 0
  return {
    qualifiedMovingGrip:
      qualified && projection >= 3 * speed * 0.4 && Math.min(...swings) >= 2 && support >= 450,
    projectionM: projection,
    result: {
      qualified,
      physicalHold,
      valid,
      recovered,
      longestSeatedHoldSeconds: longest * 0.005,
      finalSeatedHoldSeconds: continuous * 0.005,
      steadyRelativeDriftM: steadyDrift,
      steadyRelativeAngleRad: steadyAngle,
      maxRelativeDriftM: drift,
      maxRelativeAngleRad: angle,
      floorContact,
      nonhandContact,
      peakActuatorForceFraction: motor,
      maxContactForceN: peak,
      actualFingerMotionRad: fingerMotion,
      minRootHeightM: minRoot,
      maxRootOrientationRad: orientation,
      actualMaxRollPitchTiltRad: tilt,
      rootDisplacementM: diff(Array.from(d.qpos.slice(0, 3)), root0),
      movementDisplacementM: movement,
      movementSupportedSwings: swings,
      movementSupportTicks: support,
      physicalTimeSeconds: d.time,
      contactTicks: seen,
      finalContactGroups: finalGroups,
    },
  }
}
const rows = []
let movingMatches = 0,
  holdMatches = 0,
  recoveryMatches = 0,
  overlapMatches = 0,
  maxPositionDelta = 0,
  maxHoldDelta = 0
try {
  for (const [i, c] of p.cases.entries()) {
    const n = native.results[i],
      row = { id: c.id, split: c.split }
    for (const mode of ['active', 'fixed']) {
      const r = await run(c, mode),
        ref = n[mode]
      row[mode] = r
      movingMatches += Number(Boolean(r.qualifiedMovingGrip) === Boolean(ref.qualifiedMovingGrip))
      holdMatches += Number(Boolean(r.result.physicalHold) === Boolean(ref.result.physicalHold))
      recoveryMatches += Number(Boolean(r.result.recovered) === Boolean(ref.result.recovered))
      overlapMatches += Number(
        Boolean(r.result.initialDeepOverlap?.length) === Boolean(ref.result.initial.deepOverlap.length),
      )
      if (r.result.rootDisplacementM && ref.result.rootDisplacementM)
        maxPositionDelta = Math.max(
          maxPositionDelta,
          norm(diff(r.result.rootDisplacementM, ref.result.rootDisplacementM)),
        )
      if (
        r.result.longestSeatedHoldSeconds !== undefined &&
        ref.result.longestSeatedHoldSeconds !== undefined
      )
        maxHoldDelta = Math.max(
          maxHoldDelta,
          Math.abs(r.result.longestSeatedHoldSeconds - ref.result.longestSeatedHoldSeconds),
        )
    }
    rows.push(row)
    console.log(
      c.id,
      row.active.qualifiedMovingGrip,
      row.fixed.result.physicalHold,
      row.active.result.longestSeatedHoldSeconds,
    )
  }
  const summary = {}
  for (const split of ['narrow', 'broad']) {
    const rs = rows.filter((r) => r.split === split)
    summary[split] = {
      trials: rs.length,
      activeQualifiedMovingGrip: rs.filter((x) => x.active.qualifiedMovingGrip).length,
      fixedPhysicalHold: rs.filter((x) => x.fixed.result.physicalHold).length,
    }
  }
  const report = {
    modelSha256: p.modelSha256,
    actorSha256: p.actorSha256,
    backend: 'Actual MuJoCo WASM + ONNX Runtime WASM; no prerecorded motion',
    nativeSummary: native.summary,
    wasmSummary: summary,
    decisionsCompared: rows.length * 2,
    movingMatches,
    holdMatches,
    recoveryMatches,
    overlapMatches,
    maxRootPositionDifferenceM: maxPositionDelta,
    maxHoldDifferenceSeconds: maxHoldDelta,
    results: rows,
  }
  await writeFile(dir + '/free-racket-grip-wasm.json', JSON.stringify(report, null, 2) + '\n')
  console.log('FINAL', JSON.stringify({ ...report, results: undefined }))
  assert.equal(movingMatches, rows.length * 2, 'moving grip parity')
  assert.equal(holdMatches, rows.length * 2, 'physical hold parity')
  assert.equal(recoveryMatches, rows.length * 2, 'recovery parity')
  assert.equal(overlapMatches, rows.length * 2, 'initial overlap parity')
  assert.ok(maxPositionDelta < 0.01, 'root position tolerance')
  assert.ok(maxHoldDelta <= 0.005, 'hold duration tolerance')
} catch (error) {
  console.error('REPLAY FAILURE:', error?.message || String(error))
  throw error
} finally {
  forceBuffer.delete()
  await close()
}
