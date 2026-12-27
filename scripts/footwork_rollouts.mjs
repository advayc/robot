// Matched movement trials. The first trial of a group uses the untuned gait.
// In evaluation mode compare that controller with the current deployed weights.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { features, gait, LOWER_DOF, plant, READY } from '../src/arena/side-on-badminton/footwork.js'

const [output, groups = '256', seed = '440757', mode = 'sample'] = process.argv.slice(2)
if (
  !Number.isSafeInteger(+seed) ||
  !output ||
  !(Number.isInteger(+groups) && +groups > 0) ||
  !['sample', 'evaluate'].includes(mode)
)
  throw Error('Expected output.json [groups] [seed] [sample|evaluate]')
let rng = Number(seed)
const uniform = () => (rng = (Math.imul(1664525, rng) + 1013904223) >>> 0) / 4294967296
const weightsSHA256 = createHash('sha256')
  .update(readFileSync('src/arena/side-on-badminton/gait.json'))
  .digest('hex')
const engine = await load()
const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
const { m, d } = sim
const force = new engine.DoubleBuffer(6)
const pads = ['left', 'right'].map((name) => engine.mj_name2id(m, 5, name + '_foot4_collision0'))
function trial(x, action) {
  const [dx, dy, , seconds] = x
  sim.feed([0, -4, 4], [0, -1, -1])
  const path = sim.steps([0, 0], [dx, dy], 0, seconds, action, x.slice(6, 8), x.slice(8))
  d.qpos.set(path[0][1])
  engine.mj_forward(m, d)
  sim.motions[0] = { path }
  let tracking = 0,
    effort = 0,
    unloaded = 0,
    peak = 0,
    peakLoad = 0,
    slip = 0,
    n = 0
  for (let tick = 0; d.time < seconds + 0.07; tick++) {
    sim.step()
    if (tick % 8) continue
    n++
    const u = d.actuator_force,
      v = d.qvel
    for (let i = 0; i < LOWER_DOF; i++) {
      effort += (u[i] / m.actuator_forcerange[2 * i + 1]) ** 2
      if (i >= 3) peak = Math.max(peak, Math.abs(v[i]))
    }
    tracking += Math.hypot(...sim.goal.subarray(0, 3).map((y, i) => y - d.qpos[i]))
    let support = 0
    const contacts = d.contact
    for (let j = 0; j < d.ncon; j++) {
      const c = contacts.get(j)
      const id = pads.includes(c.geom2) ? c.geom2 : c.geom1
      if (pads.includes(id)) {
        engine.mj_contactForce(m, d, j, force)
        const load = force.GetView()[0]
        const b = m.geom_bodyid[id],
          k = 6 * b,
          r = 3 * m.body_rootid[b],
          v = d.cvel
        const [x, y, z] = c.pos.map((p, i) => p - d.subtree_com[r + i])
        slip +=
          load * Math.hypot(v[k + 3] + v[k + 1] * z - v[k + 2] * y, v[k + 4] + v[k + 2] * x - v[k] * z)
        support += load
      }
      c.delete()
    }
    contacts.delete()
    peakLoad = Math.max(peakLoad, support)
    if (support < 10) unloaded++
  }
  const error = Math.hypot(dx - d.qpos[0], dy - d.qpos[1], x[8] - d.qpos[2])
  return {
    action,
    tracking: tracking / n,
    effort: effort / n,
    unloaded: unloaded / n,
    peak,
    peakLoad,
    slip: slip / (300 * n),
    error,
  }
}
try {
  const data = []
  for (let i = 0; i < Number(groups); i++) {
    const angle = 2 * Math.PI * uniform(),
      seconds = 0.57 + 0.68 * uniform()
    const length = seconds * (0.12 + uniform() * 0.96)
    const dx = length * Math.cos(angle),
      dy = length * Math.sin(angle)
    const returning = uniform() < 0.45
    const stance = plant(returning ? -dy : dy, uniform() < 0.4, uniform() < 0.23)
    const x = features(dx, dy, seconds, returning ? stance : READY, returning ? READY : stance)
    const actions = [Array(5).fill(0)]
    if (mode === 'evaluate') actions.push(gait(x))
    else for (let j = 0; j < 7; j++) actions.push(Array.from({ length: 5 }, () => 2 * uniform() - 1))
    data.push({ x, trials: actions.map((a) => trial(x, a)) })
    if ((i + 1) % 32 === 0) console.log(i + 1)
  }
  function summarize(index) {
    const measurements = data.map((row) => row.trials[index])
    const mean = (key) => measurements.reduce((s, t) => s + t[key], 0) / measurements.length
    return {
      meanPeakLoadN: mean('peakLoad'),
      meanUnloadedFraction: mean('unloaded'),
      meanPeakJointRadPerSec: mean('peak'),
      meanSquaredMotorFractionSum: mean('effort'),
      meanLoadWeightedSlipMpsAt300N: mean('slip'),
      meanPathErrorM: mean('tracking'),
      meanFinalErrorM: mean('error'),
      worstFinalErrorM: Math.max(...measurements.map((t) => t.error)),
      worstPeakLoadN: Math.max(...measurements.map((t) => t.peakLoad)),
    }
  }
  const evaluation = mode === 'evaluate'
  const report = evaluation
    ? {
        weightsSHA256,
        movements: data.length,
        seed: Number(seed),
        sampleHz: 250,
        minLoadN: 10,
        fixed: summarize(0),
        trained: summarize(1),
      }
    : data
  writeFileSync(
    output,
    JSON.stringify(
      report,
      (_, x) => (typeof x === 'number' ? Number(x.toFixed(7)) : x),
      evaluation ? 2 : undefined,
    ) + (evaluation ? '\n' : ''),
  )
} finally {
  force.delete()
  sim.close()
}
