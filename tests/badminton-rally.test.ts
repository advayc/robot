import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { ASSETS, type Drill } from '../src/arena/side-on-badminton/contract'
import { createRally, DRILLS } from '../src/arena/side-on-badminton/rally.js'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')
type Court = ReturnType<typeof createRally>
function play(sim: Court, drill: Drill, seed = 1, hz = 60, inspect?: () => void) {
  const run = sim.run({ drill, seed }, hz)
  for (;;) {
    const step = run.next()
    if (step.done) return step.value
    inspect?.()
  }
}

test('one free shuttle crosses between independently actuated players until the rally ends', async () => {
  assert.equal(createHash('sha256').update(xml).digest('hex'), ASSETS.rally)
  const sim = createRally(await load(), xml)
  try {
    const { m, d } = sim
    assert.equal(m.nu, 62)
    assert.ok(m.actuator_forcelimited.every(Boolean))
    assert.equal(m.neq, 0)
    assert.equal(m.opt.timestep, 0.0005)
    const rails = [0, 1, 31, 32]
    const min = rails.map(() => Infinity),
      max = rails.map(() => -Infinity)
    let last: number[] | undefined
    const r = play(sim, 'rally', 1, 120, () => {
      const p = Array.from(d.qpos.slice(62, 65)) as number[]
      if (last)
        assert.ok(Math.hypot(...p.map((x, j) => x - last![j])) < 0.112, 'discontinuous shuttle flight')
      last = p
      for (const [i, rail] of rails.entries()) {
        min[i] = Math.min(min[i], d.qpos[rail])
        max[i] = Math.max(max[i], d.qpos[rail])
      }
    })
    for (const i of [0, 2]) assert.ok(Math.max(max[i] - min[i], max[i + 1] - min[i + 1]) > 0.16)
    assert.ok(r.contacts.length >= 7)
    assert.equal(r.contacts.length, r.clearances.length)
    assert.ok(r.clearances.every((margin: number) => margin > 0))
    assert.ok(!r.netHit && r.landing)
    assert.equal(r.reason, 'in')
    for (const [i, c] of r.contacts.entries()) {
      assert.equal(c.player, i % 2)
      assert.ok(c.cork && c.face)
      assert.ok(c.exitVelocity[1] * (1 - 2 * c.player) > 3)
      assert.ok((c.position[1] - 1) * (1 - 2 * c.player) < 0)
    }
    assert.deepEqual(play(sim, 'rally', 1, 24), r, 'contact result independent of render speed')
    const other = play(sim, 'rally', 117125857)
    assert.notDeepEqual(
      other.contacts.map((c) => c.stroke),
      r.contacts.map((c) => c.stroke),
    )
  } finally {
    sim.close()
  }
})

test('every drill has a measured hit, a net crossing and a free landing', async () => {
  const sim = createRally(await load(), xml)
  try {
    for (const drill of DRILLS.filter((d) => d !== 'rally')) {
      const result = play(sim, drill)
      assert.equal(result.contacts.length, 1, drill)
      const [c] = result.contacts
      assert.ok(c.cork && c.face, drill)
      assert.equal(c.stroke, drill)
      assert.ok(result.clearances[0] > 0 && !result.netHit, drill)
      assert.ok(result.winner === 0 && result.reason === 'in' && result.landing, drill)
      if (drill === 'smash')
        assert.ok(c.position[2] > 1.6 && c.exitVelocity[2] < -0.35 && c.exitSpeed > 9)
      if (drill === 'clear')
        assert.ok(c.position[2] > 1.4 && c.exitVelocity[2] > 6 && result.landing[1] > 5)
      if (drill === 'net') assert.ok(result.landing[1] < 2.4 && c.exitSpeed < 5)
      if (drill === 'backhand') assert.ok(c.position[0] < 0)
      if (drill === 'serve')
        assert.ok(c.position[2] < 1.15 && result.landing[0] < 0.5 && result.landing[1] > 2.98)
    }
    let diverted = false
    const miss = play(sim, 'rally', 1, 60, () => {
      if (sim.d.time > 0.18 && !diverted) {
        sim.d.qvel[62] += 3
        diverted = true
      }
    })
    assert.ok(diverted)
    assert.equal(miss.contacts.length, 0, 'a missed first strike must stop the rally')
    assert.equal(miss.winner, 1)
  } finally {
    sim.close()
  }
})
