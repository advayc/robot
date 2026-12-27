// Collect complete push-offs, airborne contacts and landings for the jump policy.
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import {
  attackAction,
  createRally,
  SMASH_HEIGHT,
  smashVelocity,
} from '../src/arena/side-on-badminton/rally.js'
import { PLAYER_DOF, SHUTTLE_OFFSET } from '../src/arena/side-on-badminton/footwork.js'
const [output, count = '1600', source = '961187', mode = 'sample'] = process.argv.slice(2)
if (!output || !Number.isSafeInteger(+count) || +count < 1 || !['sample', 'evaluate'].includes(mode))
  throw Error('Expected output.json [count] [seed] [sample|evaluate]')
const engine = await load()
const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
const { m, d } = sim
const face = engine.mj_name2id(m, 5, 'racket_face0')
const cork = engine.mj_name2id(m, 5, 'shuttle_cork')
let seed = Number(source)
const range = (a, b) =>
  a + (b - a) * ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
const rows = []
function trial(height, incoming, action) {
  const hit = 0.705
  const start = sim.fly([0.155, -0.74, height], incoming, -hit)
  sim.feed(start.p, start.v)
  const shot = sim.smash([0, 0], hit, action)
  sim.motions[0] = shot
  let contact = 0,
    peak = 0,
    jointRate = 0,
    out
  for (let i = 0; i < 2640; i++) {
    sim.step()
    peak = Math.max(peak, d.qfrc_constraint[2])
    for (let k = 3; k < PLAYER_DOF; k++) jointRate = Math.max(jointRate, Math.abs(d.qvel[k]))
    if (!contact && d.time > hit - 0.04 && d.ncon) {
      const collisions = d.contact
      for (let j = 0; j < d.ncon; j++) {
        const c = collisions.get(j)
        if ((c.geom1 === face && c.geom2 === cork) || (c.geom1 === cork && c.geom2 === face))
          contact = d.time
        c.delete()
      }
      collisions.delete()
    }
    if (!out && contact && d.time - contact >= 0.009)
      out = Array.from(d.qvel.slice(SHUTTLE_OFFSET, SHUTTLE_OFFSET + 3))
    if (!contact && d.time > hit + 0.038) return
  }
  return { out, peak, jointRate }
}
function example() {
  const launch = range(3.185, 3.24)
  const action = [range(-0.28, 0.37), range(-0.08, 0.17), range(7.3, 10.6), launch]
  // Vary interception height independently of leg extension around the expected arc.
  const height = SMASH_HEIGHT + 0.18 * (launch - 3.215) + range(-0.016, 0.016)
  const incoming = [range(-1.6, 1.6), range(-3.35, -1.1), range(-5.9, -3.45)]
  const result = trial(height, incoming, action)
  if (!result) return
  const { out, peak, jointRate } = result
  if (out && out[1] > 8 && out[2] < 0.6 && peak < 2500 && jointRate < 23)
    rows.push([height, ...incoming, ...out, ...action, peak, jointRate])
}
function comparison() {
  const height = SMASH_HEIGHT + range(-0.014, 0.014)
  const incoming = [range(-1.3, 1.3), range(-2.9, -1.4), range(-5.6, -3.8)]
  const p = [0.155, 1 - range(0.98, 1.56), height]
  const target = [p[0] + range(-0.64, 0.64), 2.83, 0.89]
  const desired = smashVelocity(p, target)
  function evaluate(action) {
    // Use identical body-relative feeds, with no net or opponent intervention
    // in the nine milliseconds between impact and the velocity sample.
    const result = trial(height, incoming, action)
    if (!result?.out) return null
    const { out, peak, jointRate } = result
    return {
      error: Math.hypot(...out.map((x, j) => x - desired[j])),
      downward: out[2] < 0,
      peak,
      jointRate,
    }
  }
  const fixed = evaluate([Math.atan2(desired[0], desired[1]) + 0.04, 0.07, 9.0, 3.21])
  const trained = evaluate(attackAction(p, incoming, target))
  rows.push({ fixed, trained })
}
function metrics(key) {
  const hits = rows.map((row) => row[key]).filter(Boolean)
  return {
    contacts: hits.length,
    downward: hits.filter((hit) => hit.downward).length,
    meanVelocityErrorMps: hits.length ? hits.reduce((s, hit) => s + hit.error, 0) / hits.length : null,
    peakSupportN: Math.max(...hits.map((hit) => hit.peak)),
    peakJointRadS: Math.max(...hits.map((hit) => hit.jointRate)),
  }
}
try {
  for (let i = 0; i < Number(count); i++) {
    if (mode === 'evaluate') comparison()
    else example()
    if ((i + 1) % 100 === 0) console.log(i + 1, rows.length)
  }
  const report = { seed: Number(source), attempts: Number(count) }
  if (mode === 'evaluate') {
    const results = { ...report, fixed: metrics('fixed'), trained: metrics('trained') }
    console.log(results)
    writeFileSync(output, JSON.stringify(results, null, 2) + '\n')
  } else {
    console.log('Usable jumps', rows.length, 'of', count)
    writeFileSync(
      output,
      JSON.stringify({ ...report, rows: rows.map((row) => row.map((x) => +x.toFixed(7))) }),
    )
  }
} finally {
  sim.close()
}
