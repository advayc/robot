/** Native-reference / exact shipped MuJoCo WASM replay, including real misses. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { verifyBadmintonContract, type ServeCase } from '../src/arena/humanoid-badminton/contract'
import { HumanoidBadmintonWorld } from '../src/arena/humanoid-badminton/world'
const xml = readFileSync('public/arena/g1-badminton.xml')
const raw = JSON.parse(readFileSync('public/arena/g1-badminton.json', 'utf8'))
const native = JSON.parse(readFileSync('reports/sports/g1-badminton-report.json', 'utf8'))
const all = [...native.calibratedCases, ...native.stress.cases]
const engine = await load()
const trials: object[] = []
let maxError = 0,
  dragError = 0,
  freeSamples = 0,
  scoreMatches = 0,
  recoveryMatches = 0,
  activeMatches = 0,
  netMatches = 0
for (const trial of all) {
  const c = trial.case
  const v = c.velocity,
    length = Math.hypot(...v),
    axis = v.map((x: number) => -x / length)
  const q = [1 + axis[2], -axis[1], axis[0], 0],
    norm = Math.hypot(...q)
  const serve: ServeCase = {
    ...c,
    shuttleQpos: [...c.position, ...q.map((x) => x / norm)],
    shuttleQvel: [...v, 0, 0, 0],
  }
  const spec = await verifyBadmintonContract({ ...raw, serveCases: [serve] }, xml)
  const world = new HumanoidBadmintonWorld(engine, xml.toString(), spec)
  const m = world.m,
    d = world.d
  const ids = new Set(['shuttle_cork', 'shuttle_skirt'].map((n) => engine.mj_name2id(m, 5, n)))
  const body = engine.mj_name2id(m, 1, 'sports_shuttle')
  let frames = 0,
    timing = 0
  try {
    while (!world.finished) {
      const before = Array.from(d.qvel.slice(35, 38) as Float64Array)
      world.step()
      const after = Array.from(d.qvel.slice(35, 38) as Float64Array)
      const contacts = d.contact
      let free = true
      try {
        for (let i = 0; i < d.ncon; i++) {
          const c = contacts.get(i)!
          if (c.dist <= 0 && (ids.has(c.geom1) || ids.has(c.geom2))) free = false
          c.delete()
        }
      } finally {
        contacts.delete()
      }
      if (free) {
        freeSamples++
        const actual = after.map((v, i) => (v - before[i]) / 0.002)
        const expected = Array.from(d.xfrc_applied.slice(body * 6, body * 6 + 3) as Float64Array).map(
          (f, i) => f / 0.005 + raw.aerodynamics.gravity[i],
        )
        dragError = Math.max(dragError, Math.hypot(...actual.map((x, i) => x - expected[i])))
      }
      const target = Math.round((frames + 1) / 60 / 0.002)
      if (Math.round(world.time / 0.002) === target) {
        frames++
        timing = Math.max(timing, Math.abs(world.time - frames / 60))
      }
    }
    const r = world.result,
      n = trial.result
    assert.equal(frames, 276)
    if (trials.length < 4) {
      assert.equal(r.score, n.score, trial.case.name + ' score')
      assert.equal(r.recovered, n.recovered, trial.case.name + ' recovery')
      assert.equal(r.active, n.active, trial.case.name + ' active')
    }
    scoreMatches += Number(r.score === n.score)
    recoveryMatches += Number(r.recovered === n.recovered)
    activeMatches += Number(r.active === n.active)
    netMatches += Number(r.netHit === n.net_hit)
    if (r.landing && n.landing_x !== null)
      maxError = Math.max(maxError, Math.hypot(r.landing[0] - n.landing_x, r.landing[1] - n.landing_y))
    trials.push({
      name: c.name,
      native: {
        score: n.score,
        recovered: n.recovered,
        active: n.active,
        netHit: n.net_hit,
        landing: [n.landing_x, n.landing_y],
      },
      score: r.score,
      recovered: r.recovered,
      active: r.active,
      netHit: r.netHit,
      clearance: r.clearance,
      landing: r.landing,
      contactTime: r.contactTime,
      frames,
      maxTimeError: timing,
    })
    console.log(c.name, r.score, r.recovered, r.active, r.landing)
  } finally {
    world.dispose()
  }
}
assert.equal(scoreMatches, trials.length)
assert.equal(recoveryMatches, trials.length)
assert.equal(activeMatches, trials.length)
assert.ok(freeSamples > 100)
assert.ok(dragError < 1e-5)
// Mesh/contact solver differences can diverge over a full episode.
// Report every disagreement; only deterministic selected-score gates are asserted.
writeFileSync(
  'reports/sports/g1-badminton-wasm.json',
  JSON.stringify(
    {
      backend: 'MuJoCo WASM (browser solver)',
      modelSha256: raw.modelSha256,
      scoreMatches,
      recoveryMatches,
      activeMatches,
      netMatches,
      freeSamples,
      dragError,
      maxLandingError: maxError,
      trials,
    },
    null,
    2,
  ) + '\n',
)
console.log('PASS', trials.length, freeSamples, dragError, maxError)
