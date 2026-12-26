import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import { CarryWorld, verifyCarryPlan } from '../src/arena/humanoid-carry/world'

test('regulation G1 possession step is exact native/WASM parity under free dynamics', async () => {
  const xml = await readFile('public/arena/g1-basketball-dribble.xml')
  const raw = JSON.parse(await readFile('public/arena/g1-basketball-carry.json', 'utf8'))
  const report = JSON.parse(await readFile('reports/g1-basketball-carry-native.json', 'utf8'))
  assert.equal(report.trials.length, 6)
  assert.equal(report.passCount, 5)
  assert.ok(
    report.trials.every(
      (r: any) => r.ballFloorTicks === 0 && r.endPads.left === 4 && r.endPads.right === 4,
    ),
  )
  await assert.rejects(() => verifyCarryPlan(raw, Buffer.from(xml.toString() + ' ')), /digest/)
  const p = await verifyCarryPlan(raw, xml),
    engine = await load(),
    world = new CarryWorld(engine, xml.toString(), p)
  try {
    let prev: any
    for (let run = 0; run < 2; run++) {
      assert.equal(world.time, 0)
      assert.equal(world.telemetry.hands, 2)
      for (let i = 0; i < 6300; i++) {
        world.step()
        assert.ok(Math.abs(world.time - (i + 1) * 0.002) < 1e-9)
      }
      assert.equal(world.time, 12.6)
      assert.ok(world.finished)
      const r = world.telemetry
      assert.equal(r.stage, 'recovered')
      assert.equal(r.pads, 8)
      assert.equal(r.hands, 2)
      assert.equal(r.dualContactFraction, 1)
      for (const [k, v] of [
        ['ballAdvance', p.expected.nativeBallAdvanceM],
        ['pelvisAdvance', p.expected.nativePelvisAdvanceM],
        ['footAdvance', p.expected.nativeSwingFootAdvanceM],
        ['maxLift', p.expected.nativeClearanceM],
        ['supportedSeconds', p.expected.nativeSupportedSwingS],
      ] as const)
        assert.ok(Math.abs(r[k] - v) < 1e-9, k)
      assert.ok(r.peakForceFraction < 0.43)
      assert.ok(r.maxRelativeDrift < 0.008)
      assert.ok(r.maxStanceSlip < 0.0041)
      if (prev) assert.deepEqual(r, prev)
      prev = { ...r }
      assert.throws(() => world.step(), /reset/)
      world.reset()
    }
  } finally {
    world.dispose()
  }
})
