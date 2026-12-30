import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { FlexWorld, stepsPerTrial, validateSettings } from '../src/flex/world'
test('flex settings are bounded', () => {
  assert.throws(() => validateSettings('neural', 0.3))
  assert.throws(() => validateSettings('soft', NaN))
  assert.throws(() => validateSettings('soft', 1))
})
test('actual MuJoCo WASM net deforms, catches ball, remains anchored and distinguishes stiffness', async () => {
  const engine = await load(),
    xml = readFileSync('public/flex/net.xml', 'utf8')
  const results = []
  for (const material of ['soft', 'medium', 'firm'] as const) {
    const w = new FlexWorld(engine, xml, material)
    try {
      while (!w.finished) w.step()
      const r = w.result
      console.log(r)
      assert.ok(r.contactSteps > 0)
      assert.ok(r.peakCenterSag > 0.07)
      assert.ok(r.anchorDrift < 1e-7)
      assert.ok(r.minimumBallZ > 0.25)
      assert.ok(r.finished && r.simulatedSeconds === 3)
      const sag = r.peakCenterSag
      w.reset(0.37)
      while (!w.finished) w.step()
      assert.ok(Math.abs(w.result.peakCenterSag - sag) < 1e-7)
      results.push(r)
    } finally {
      w.dispose()
    }
  }
  assert.ok(results[0].peakCenterSag > results[1].peakCenterSag + 0.05)
  assert.ok(results[1].peakCenterSag > results[2].peakCenterSag + 0.05)
  const expected = JSON.parse(readFileSync('public/flex/baseline-report.json', 'utf8'))
  for (const r of results) {
    const native = expected.trials.find((x: { material: string }) => x.material === r.material)
    assert.ok(Math.abs(r.peakCenterSag - native.peakCenterSag) < 1e-8)
    assert.equal(r.contactSteps, native.contactSteps)
    assert.ok(Math.abs(r.minimumBallZ - native.minimumBallZ) < 1e-8)
  }
})

test('a failed final solver step cannot produce a completed trial', async () => {
  const engine = await load()
  const xml = readFileSync('public/flex/net.xml', 'utf8')
  const world = new FlexWorld(engine, xml)
  try {
    for (let step = 1; step < stepsPerTrial; step++) world.step()
    world.d.time = 0
    assert.throws(() => world.step(), /Invalid simulation state/)
    assert.equal(world.result.finished, false)
    world.reset()
    assert.equal(world.result.simulatedSeconds, 0)
  } finally {
    world.dispose()
  }
})
