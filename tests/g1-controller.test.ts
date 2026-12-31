import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { peakForceRatio } from '../src/embodiments/learned-g1/controller'
import { OfficialG1World } from '../src/embodiments/learned-g1/world'

test('force peaks use both range endpoints, exact division and fresh views each tick', () => {
  let forces = 0,
    ranges = 0
  const samples = [
    [-7, 3],
    [1, -6],
    [0, 0],
    [NaN, 0],
  ]
  const d = {
    get actuator_force() {
      return new Float64Array(samples[forces++])
    },
  }
  const m = {
    get actuator_forcerange() {
      return new Float64Array([-10, 1, -2, ranges++ === 0 ? 10 : 8])
    },
  }
  let peak = peakForceRatio(m, d, 0)
  assert.equal(peak, 7 / 10)
  peak = peakForceRatio(m, d, peak)
  assert.equal(peak, 6 / 8)
  assert.equal(peakForceRatio(m, d, peak), peak)
  assert.ok(Number.isNaN(peakForceRatio(m, d, peak)))
  assert.deepEqual([forces, ranges], [4, 4])
})

test('only a committed action advances gait and samples all four physics ticks', async () => {
  const base = 'public/policies/unitree-g1/'
  const policy = JSON.parse(await readFile(base + 'manifest.json', 'utf8'))
  const xml = await readFile(base + 'physics.xml', 'utf8')
  const observations: Float32Array[] = []
  const world = new OfficialG1World(await load(), xml, policy, async (obs) => {
    observations.push(obs)
    return new Float32Array(29).fill(0.1)
  })
  try {
    const step = () => world.step(policy.commands[1])
    const ctrl = world.d.ctrl.slice()
    let ticks = 0
    const limit = world.m.actuator_forcerange[57]
    Object.defineProperty(world.d, 'actuator_force', {
      get() {
        const force = new Float64Array(29)
        force[28] = [0, -limit, 0, 0][ticks++]
        return force
      },
    })
    for (const cancel of [() => world.cancelPendingStep(), () => world.reset()]) {
      const pending = step()
      cancel()
      assert.equal(await pending, false)
      assert.equal(world.time, 0)
      assert.deepEqual(world.d.ctrl, ctrl)
    }
    assert.equal(ticks, 0)
    assert.equal(await step(), true)
    assert.equal(world.time, 0.02)
    assert.equal(ticks, 4)
    assert.equal(world.telemetry.forceRatio, 1)
    assert.deepEqual(observations[1], observations[0])
    assert.deepEqual(observations[2], observations[0])
  } finally {
    world.dispose()
  }
})
