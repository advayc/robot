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

test('chest hold, knee drive, clean release and recovery on both showcase shots', async () => {
  const xml = readFileSync('public/arena/g1-basketball.xml')
  const contract = await verifyShotContract(
    JSON.parse(readFileSync('public/arena/g1-basketball.json', 'utf8')),
    xml,
  )
  const engine = await load()
  const world = new HumanoidShotWorld(engine, xml.toString(), contract)
  const { m, d } = world
  const knee = m.jnt_qposadr[engine.mj_name2id(m, 3, 'right_knee_joint')]
  const elbow = engine.mj_name2id(m, 1, 'right_elbow_link')
  const wrist = engine.mj_name2id(m, 1, 'right_wrist_yaw_link')
  try {
    let setHeight = 0
    for (const style of ['set', 'arc'] as const) {
      world.reset(style)
      assert.ok(world.result.touchingLeft && world.result.touchingRight)
      assert.ok(world.ball[0] < 0.3 && world.ball[2] > 0.97)
      assert.ok(d.xpos[wrist * 3 + 2] > d.xpos[elbow * 3 + 2] + 0.06)
      let flexion = 0,
        extension = Infinity,
        freeSince: number | undefined
      while (!world.finished) {
        const vz = d.qvel[37]
        world.step()
        flexion = Math.max(flexion, d.qpos[knee])
        extension = Math.min(extension, d.qpos[knee])
        for (let i = 0; i < m.nu; i++) {
          if (d.ctrl[i] < m.actuator_ctrlrange[2 * i] || d.ctrl[i] > m.actuator_ctrlrange[2 * i + 1])
            assert.fail('Out-of-range servo ' + i + ' at ' + world.time)
        }
        const r = world.result
        assert.ok(r.finalFootPads >= 4)
        if (world.time < 0.93)
          assert.ok(r.touchingLeft || r.touchingRight, 'hand support at ' + world.time)
        if (r.crossing === null) {
          // After separation, every vertical velocity step must be gravity alone.
          const inFlight = Math.abs(d.qvel[37] - vz + 9.81 * contract.timestep) < 1e-8
          if (inFlight) freeSince ??= world.time
          else assert.equal(freeSince, undefined, 'second touch before hoop')
        }
      }
      const r = world.result
      assert.ok(flexion - extension > 0.48)
      assert.equal(r.holdBothFraction, 1)
      assert.ok(freeSince && freeSince > 0.9 && freeSince < 1)
      assert.ok(r.scored && r.upright && r.finalFootPads === 8)
      assert.ok(r.crossing !== null && r.crossing < 0.012)
      assert.ok(r.secondsSinceContact !== null && r.secondsSinceContact > 0.45)
      assert.ok(!r.touchingLeft && !r.touchingRight)
      if (style === 'set') setHeight = r.maxBallHeight
      else assert.ok(r.maxBallHeight - setHeight > 0.15)
    }
  } finally {
    world.dispose()
  }
})
