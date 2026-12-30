import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { measureSmash } from '../scripts/measure_smash.mjs'
import { PLAYER_DOF } from '../src/arena/side-on-badminton/footwork.js'
import { createRally } from '../src/arena/side-on-badminton/rally.js'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')

test('the jump swing turns through contact and carries the racket across the body', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  try {
    for (const seed of [1, 145, 2661747186]) {
      const swing = measureSmash(engine, sim, seed)
      assert.ok(swing.riseFromTakeoffM > 0.31 && swing.peakClearanceM > 0.37, 'body and feet rise')
      assert.ok(swing.flightSeconds > 0.52 && swing.flightMotorPeakN === 0, 'unpowered vertical flight')
      assert.ok(Math.abs(swing.contactAfterApexMs) < 25, 'intercept near the apex')
      assert.ok(swing.peakSupportN < 2500, 'control the floor load through push-off and landing')
      assert.ok(swing.waistArcDeg > 60 && swing.wristRollArcDeg > 60, 'load and rotate into the shot')
      assert.ok(Math.abs(swing.peakSpeedOffsetMs) < 10, 'string bed peaks near impact')
      assert.ok(swing.contactHeightM > 2.02 && swing.exitSpeedMps > 14 && swing.downwardMps > 3.3)
      assert.ok(swing.followThroughMinMps > 3, 'no pause in the first part of the follow-through')
      assert.ok(swing.acrossMidlineM > 0.17, 'finish to the left of the pelvis')
      assert.ok(swing.upperBodyPeakRadS < 15, 'no sudden joint whip on recovery')
    }
  } finally {
    sim.close()
  }
})

test('both receivers step wider and load their legs before the first return', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  try {
    for (const server of [0, 1]) {
      const receiver = 1 - server
      const ankle = (side: string) =>
        engine.mj_name2id(sim.m, engine.mjtObj.mjOBJ_BODY.value, side + '_ankle_pitch_link' + receiver)
      const left = 3 * ankle('left')
      const right = 3 * ankle('right')
      const spread = () => Math.abs(sim.d.xpos[left] - sim.d.xpos[right])
      const run = sim.run({ drill: 'rally', seed: 1, server }, 120)
      run.next()
      const initial = spread()
      for (const point of run) {
        if (point.contacts.length) break
      }
      assert.ok(spread() > initial + 0.05, 'ankles move apart by at least 5 cm')
      assert.ok(sim.d.qpos[receiver * PLAYER_DOF + 2] < -0.025, 'pelvis lowers into the split')
    }
  } finally {
    sim.close()
  }
})

test('the free hand leads a jump smash and both knees absorb the landing progressively', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { d, m } = sim
  const height = (name: string) =>
    3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, name + '_link0') + 2
  const guide = height('left_wrist_yaw')
  const shoulder = height('left_shoulder_pitch')
  const racket = height('right_wrist_yaw')
  const leftAnkleY = height('left_ankle_pitch') - 1
  const rightAnkleY = height('right_ankle_pitch') - 1
  try {
    let lead = -Infinity
    let follow = -Infinity
    let leadingFrames = 0
    let behind = 0
    let ahead = 0
    let last: number[] | undefined
    let landingSamples = 0
    let largestChange = 0
    for (const point of sim.run({ drill: 'smash', seed: 1 }, 120)) {
      assert.ok(d.qpos[2] > m.jnt_range[4] && d.qpos[2] < m.jnt_range[5], 'stay off both slide stops')
      const hit = point.contacts[0]
      const stride = d.xpos[rightAnkleY] - d.xpos[leftAnkleY]
      if (!hit) {
        const reach = d.xpos[guide] - d.xpos[shoulder]
        lead = Math.max(lead, reach)
        if (reach > 0.16 && d.xpos[guide] > d.xpos[racket] + 0.06) leadingFrames++
        if (d.qpos[2] > 0.1) behind = Math.min(behind, stride)
        continue
      }
      const elapsed = d.time - hit.time
      if (elapsed < 0.01) {
        follow = d.xpos[racket] - d.xpos[guide]
        ahead = stride
      }
      if (elapsed < 0.1 || elapsed >= 0.35) continue
      const knees = [d.qvel[6], d.qvel[12]]
      if (last) {
        largestChange = Math.max(
          largestChange,
          Math.abs(knees[0] - last[0]),
          Math.abs(knees[1] - last[1]),
        )
      }
      last = knees
      landingSamples++
    }
    assert.ok(lead > 0.24 && leadingFrames >= 10, 'guide hand reaches high before the racket hand')
    assert.ok(behind < -0.12 && ahead > 0.1, 'the racket leg swings through before impact')
    assert.ok(follow > 0.45, 'guide arm folds while the racket arm extends overhead')
    assert.ok(landingSamples >= 29)
    assert.ok(largestChange < 7, 'no abrupt knee reversal in a single 120 Hz sample')
  } finally {
    sim.close()
  }
})

test('a shorter push still gives the knees time to absorb the jump landing', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { d } = sim
  try {
    // Point 11 of the seed-1 game used to land on a nearly straight leg.
    const point = { drill: 'rally', seed: 351791, server: 1, serviceRight: true }
    let peak = 0
    let blocked = false
    for (const frame of sim.run(point, 2000)) {
      const hit = frame.contacts[2]
      if (!hit) continue
      const elapsed = d.time - hit.time
      if (elapsed < 0.15) continue
      assert.equal(d.ctrl[PLAYER_DOF + 2], 0, 'vertical motor stays off through braking')
      peak = Math.max(peak, d.qfrc_constraint[PLAYER_DOF + 2])
      if (elapsed >= 0.4) {
        assert.equal(hit.player, 1)
        assert.ok(hit.airborne && hit.face && hit.cork)
        blocked = frame.contacts[3]?.stroke === 'block'
        break
      }
    }
    assert.ok(blocked, 'the defender still reaches the smash')
    assert.ok(peak > 500 && peak < 2500, 'control the measured support force at touchdown')
  } finally {
    sim.close()
  }
})
