import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { peakForceExcess, peakForceRatio } from '../src/sim/actuator-force'
import { validateG1Spec, withinG1ForceLimits } from '../src/embodiments/g1'
import { OfficialG1World } from '../src/embodiments/learned-g1/world'

test('force peaks preserve exact division, signed limits and the first teacher violation', () => {
  const range = [-10, 1, -2, 8]
  const peak = peakForceRatio([-7, 3], range, 0)
  assert.equal(peak, 7 / 10)
  assert.equal(peakForceRatio([1, -6], range, peak), 6 / 8)
  assert.equal(peakForceRatio([0, 0], range, peak), peak)
  assert.equal(peakForceRatio([11, NaN], range, 0, 1.000001), 1.1)
  assert.ok(Number.isNaN(peakForceRatio([11, NaN], range, 0)))
  assert.equal(peakForceExcess([4, 0], range, 0), 3)
  assert.equal(peakForceExcess([1, -6], range, 3), 4)
  assert.equal(peakForceExcess([0, 0], range, 4), 4)
})

test('the second G1 enforces its own finite per-joint limits with the original tolerance', async () => {
  const spec = validateG1Spec(JSON.parse(await readFile('public/embodiments/g1.json', 'utf8')))
  const force = new Float64Array(58)
  const lo = spec.forceMin[28] - 0.001,
    hi = spec.forceMax[28] + 0.001
  for (const f of [lo, hi, lo - 1e-9, hi + 1e-9, NaN, Infinity]) {
    force[57] = f
    assert.equal(withinG1ForceLimits(force, spec, 58), f === lo || f === hi)
  }
  assert.equal(withinG1ForceLimits(force.subarray(0, 29), spec, 58), false)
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
    let ticks = 0,
      ranges = 0
    const range = world.m.actuator_forcerange.slice()
    const limit = range[57]
    Object.defineProperty(world.m, 'actuator_forcerange', {
      get() {
        ranges++
        return range.slice()
      },
    })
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
    assert.deepEqual([ticks, ranges], [0, 0])
    assert.equal(await step(), true)
    assert.equal(world.time, 0.02)
    assert.deepEqual([ticks, ranges], [4, 4])
    assert.equal(world.telemetry.forceRatio, 1)
    assert.deepEqual(observations[1], observations[0])
    assert.deepEqual(observations[2], observations[0])
  } finally {
    world.dispose()
  }
})
