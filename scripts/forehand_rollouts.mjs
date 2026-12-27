// Collect real racket impacts using the browser's MuJoCo and ONNX runtimes.
// Invoke from the repository root. See docs/forehand-training.md.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { createSideOnPhysics, predictForehand } from '../src/arena/side-on-badminton/physics.js'

const [mode, output, shardArg = '0', totalArg = '1', weights] = process.argv.slice(2)
if (mode === 'report') {
  const rows = process.argv.slice(3).flatMap((file) => JSON.parse(readFileSync(file, 'utf8')))
  const summary = rows[0].results.map((_, index) => {
    const results = rows.map((row) => row.results[index])
    const mean = (f) => results.reduce((s, r) => s + f(r), 0) / results.length
    return {
      checkpoint: index || 'baseline',
      trials: results.length,
      legal: results.filter((r) => r.legal).length,
      retained: results.filter((r) => r.retained).length,
      recovered: results.filter((r) => r.recovered).length,
      netMarginM: mean((r) => (r.legal ? r.clearance : 0)).toFixed(4),
      meanJerk: mean((r) => r.jerk).toFixed(2),
      maxGripDriftM: Math.max(...results.map((r) => r.drift)).toFixed(4),
    }
  })
  console.table(summary)
  process.exit(0)
}
const shard = Number(shardArg),
  total = Number(totalArg)
const sizes = { train: 130, validation: 26, test: 52, standard: 13 }
if (
  !Object.hasOwn(sizes, mode) ||
  !output ||
  !Number.isInteger(shard) ||
  !Number.isInteger(total) ||
  shard < 0 ||
  shard >= total
)
  throw Error('Expected train|validation|test|standard output.json [shard total [weights.json]]')
const path = 'public/arena/side-on-badminton/g1-side-on-badminton'
const contract = JSON.parse(readFileSync(path + '.json', 'utf8'))
function loadChecked(path, digest) {
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error('Unexpected asset ' + path)
  return bytes
}
const engine = await load()
ort.env.wasm.numThreads = 1
const actor = await ort.InferenceSession.create(
  new Uint8Array(loadChecked('public/policies/unitree-g1/velocity.onnx', contract.actorSha256)),
  { executionProviders: ['wasm'] },
)
const m = engine.MjModel.from_xml_string(loadChecked(path + '.xml', contract.modelSha256).toString())
const d = new engine.MjData(m)
const sim = createSideOnPhysics(engine, m, d, contract, actor, ort)
const cases = [contract.nominal, ...contract.cases]
const arm = contract.actorJointNames
  .filter((n) => /^right_(shoulder|elbow|wrist)/.test(n))
  .map((n) => m.jnt_qposadr[engine.mj_name2id(m, 3, n)])
if (arm.length !== 7) throw Error('Unexpected arm joint layout')
function feed(i) {
  const c = structuredClone(cases[i % cases.length])
  if (mode === 'standard') return c
  let seed = { train: 414007, validation: 724165, test: 913657 }[mode] ^ Math.imul(0x9e3779b9, i + 1)
  function draw(max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed / 2147483648 - 1) * max
  }
  for (let j = 0; j < 3; j++) {
    c.coldShuttleQpos[j] += draw([0.04, 0.03, 0.045][j])
    c.coldShuttleQvel[j] += draw([0.12, 0.09, 0.16][j])
  }
  // Rotate the racket around its local handle axis BEFORE the 760 ms
  // finger warmup. The hand and racket are unconstrained during the rollout.
  const grip = c.initialMeasuredMovingGripState.qpos
  const [w, x, y, z] = grip.slice(-4)
  const t = draw(0.135) / 2,
    a = Math.cos(t),
    b = Math.sin(t)
  grip.splice(-4, 4, w * a - x * b, x * a + w * b, y * a + z * b, z * a - y * b)
  return c
}
async function rollout(c, policy) {
  const g = sim.run(c, 'active', 50, policy)
  let q,
    v,
    acc,
    energy = 0,
    count = 0
  for (;;) {
    const { done, value: r } = await g.next()
    if (done)
      return {
        legal: r.legalReturn,
        clearance: r.clearanceM,
        retained: r.retainedGrip,
        recovered: r.recovered,
        drift: r.maxGripDriftM,
        jerk: Math.sqrt(energy / count),
      }
    if (d.time < 0.441) {
      const next = arm.map((j) => d.qpos[j])
      const diff = (x, y) => x?.map((a, j) => 50 * (a - y[j]))
      const speed = q && diff(next, q)
      const acceleration = v && diff(speed, v)
      if (acc)
        for (const j of diff(acceleration, acc)) {
          energy += j * j
          count++
        }
      q = next
      v = speed
      acc = acceleration
    }
    if (mode === 'train' && (r.outgoing !== null || d.time >= 0.99)) {
      await g.return()
      const valid =
        r.impactPassivity &&
        r.episodes === 1 &&
        r.active &&
        !r.netHit &&
        r.incoming > 0 &&
        r.contactPair?.includes('shuttle_cork') &&
        r.contactPair.includes('racket_face')
      return { clearance: valid ? r.outgoing : null, jerk: Math.sqrt(energy / count) }
    }
  }
}
async function collect(c) {
  let obs
  const attempts = []
  // Sweep on both sides of a rough aiming estimate, at three independent
  // shoulder leads. No angle estimate or search runs in the shipped policy.
  for (const lead of [0.01, 0.015, 0.0225])
    for (const offset of [-0.1, -0.05, 0, 0.05, 0.1]) {
      let yaw
      const r = await rollout(c, (x) => {
        obs = x
        yaw = Math.min(0.54, Math.max(-0.42, 1.85 * (0.47 - x[0]) + offset))
        return { yaw, lead }
      })
      attempts.push({ yaw, lead, ...r })
    }
  return { obs, attempts }
}
const models = weights ? JSON.parse(readFileSync(weights, 'utf8')).checkpoints : []
const baseline = ([angle]) => ({ yaw: Math.min(0.36, Math.max(0, 1.9 * (0.42 - angle))), lead: 0 })
async function evaluate(c) {
  const results = [await rollout(c, baseline)]
  if (models.length) {
    for (const model of models) results.push(await rollout(c, (x) => predictForehand(x, model)))
  } else {
    results.push(await rollout(c))
  }
  return { results }
}
const rows = []
try {
  for (let i = shard; i < sizes[mode]; i += total) {
    const c = await sim.prepare(feed(i))
    const data = mode === 'train' ? await collect(c) : await evaluate(c)
    rows.push({ i, ...data })
    writeFileSync(output, JSON.stringify(rows))
    if (rows.length % 5 === 0) console.log(mode, shard, rows.length)
  }
} finally {
  sim.close()
  await actor.release()
}
