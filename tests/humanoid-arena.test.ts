import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { HumanoidShotWorld, verifyShotContract } from '../src/arena/humanoid/world'
import { makeTrainedWorld } from '../src/arena/humanoid/trained'
import { BasketNet } from '../src/arena/humanoid/net'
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
  for (const timestep of ['0.002', [0.002]])
    await assert.rejects(verifyShotContract({ ...raw, timestep }, xml), /not compatible/)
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

test('regulation shots use palm contact, free flight, a full-size rim and recover on both feet', async () => {
  const engine = await load()
  const xml = readFileSync('public/arena/g1-basketball-dribble.xml')
  await assert.rejects(
    makeTrainedWorld(engine, readFileSync('public/arena/g1-basketball.xml')),
    /regulation/,
  )
  for (const range of ['close', 'long'] as const) {
    const world = await makeTrainedWorld(engine, xml, range)
    try {
      const { m, d } = world
      const rim = engine.mj_name2id(m, 1, 'sports_hoop')
      assert.equal(d.xpos[3 * rim], range === 'close' ? 1.75 : 2.8)
      assert.equal(d.xpos[3 * rim + 2], 3.05)
      assert.throws(() => world.reset('lift'), /different basketball/)
      for (const offset of [-0.002, 0]) {
        world.reset()
        d.qpos[36] += offset
        engine.mj_forward(m, d)
        let airborne = 0
        let passedThrough = false
        let maxGap = 0,
          lastTouch = 0
        while (!world.finished) {
          const vz = d.qvel[37]
          world.step()
          for (let i = 0; i < m.nu; i++) {
            if (d.ctrl[i] < m.actuator_ctrlrange[i * 2] || d.ctrl[i] > m.actuator_ctrlrange[i * 2 + 1])
              assert.fail('Servo outside limits ' + i)
          }
          const r = world.result
          if (r.touchingLeft || r.touchingRight) {
            maxGap = Math.max(maxGap, world.time - lastTouch)
            lastTouch = world.time
          }
          if (world.time >= 0.8 && world.time <= 1.4) {
            assert.ok(Math.abs(d.qvel[37] - vz + 9.81 * m.opt.timestep) < 1e-8)
            airborne++
          }
          if (
            r.scored &&
            d.qpos[38] < 2.9 &&
            Math.hypot(d.qpos[36] - d.xpos[3 * rim], d.qpos[37]) < 0.225
          )
            passedThrough = true
        }
        const r = world.result
        assert.ok(r.left && r.right && r.holdBothFraction > 0.85)
        assert.ok(maxGap < 0.026 && lastTouch > 0.7)
        assert.ok(airborne >= 300 && r.releaseHeight !== null && r.releaseHeight > 1.4)
        assert.ok(r.maxBallHeight > 3.2 && r.scored && passedThrough)
        assert.ok(r.upright && r.finalFootPads === 8)
        if (offset === 0) assert.equal(r.holdBothFraction, 1)
      }
      // A lateral impulse on the free joint must turn the same motion into a miss.
      world.reset()
      while (world.time < 0.9) world.step()
      d.qvel[36] += 1
      while (!world.finished) world.step()
      assert.ok(!world.result.scored && world.result.upright)
    } finally {
      world.dispose()
    }
  }
})

test('a ball passing through the net moves the lower rows but leaves the rim fixed', () => {
  const net = new BasketNet(0.225, 0.08)
  const positions = net.mesh.geometry.getAttribute('position')
  const top = positions.getX(0),
    bottom = positions.getX(70)
  for (let i = 0; i < 220; i++) net.step(0.11, 0, -i * 0.002, 0.12, 0.002)
  assert.equal(positions.getX(0), top)
  assert.ok(positions.getX(70) > bottom + 0.04)
  for (let i = 0; i < 1000; i++) net.step(0.11, 0, -1, 0.12, 0.002)
  assert.ok(Math.abs(positions.getX(70) - bottom) < 0.002)
  net.reset()
  assert.equal(positions.getX(70), bottom)
})
