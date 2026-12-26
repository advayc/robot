import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { HumanoidShotWorld, verifyShotContract } from '../src/arena/humanoid/world'
import { crossing } from '../src/arena/humanoid/scoring'
test('positive descending clearance is based on interpolated measured ball positions', () => {
  const hoop = [0.82, 0, 1.05] as const
  assert.equal(crossing([0.72, 0, 1.04], [0.72, 0, 1.08], hoop), null)
  assert.ok(Math.abs(crossing([0.7, 0, 1.08], [0.74, 0, 1.02], hoop)! - 0.1) < 1e-9)
})
test('exact free-base G1 WASM cold resets reproduce physical cradle, shot and recovery', async () => {
  const xml = readFileSync('public/arena/g1-basketball.xml')
  const raw = JSON.parse(readFileSync('public/arena/g1-basketball.json', 'utf8'))
  const c = await verifyShotContract(raw, xml)
  await assert.rejects(verifyShotContract({ ...raw, modelSha256: '0'.repeat(64) }, xml))
  const world = new HumanoidShotWorld(await load(), xml.toString(), c)
  try {
    for (let i = 0; i < 3; i++) {
      world.reset()
      while (!world.finished) world.step()
      const r = world.result
      assert.equal(r.left, true)
      assert.equal(r.right, true)
      assert.equal(r.scored, true)
      assert.equal(r.upright, true)
      assert.equal(r.finalFootPads, 8)
      assert.ok(Math.abs(r.holdBothFraction - 0.9533333333333334) < 1e-7)
      assert.ok(Math.abs(r.crossing! - 0.09894302584792697) < 1e-7)
      assert.ok(Math.abs(r.crossingTime! - 1.74) < 1e-7)
      assert.ok(Math.abs(r.secondsSinceContact! - 0.388) < 1e-7)
      assert.ok(Math.abs(r.rootHeight - 0.7846091037083174) < 1e-7)
      assert.ok(Math.abs(r.rootTilt - 0.036567269605254894) < 1e-7)
    }
  } finally {
    world.dispose()
  }
})
