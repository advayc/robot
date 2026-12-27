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
      assert.ok(swing.riseFromTakeoffM > 0.24 && swing.peakClearanceM > 0.29, 'body and feet rise')
      assert.ok(swing.flightSeconds > 0.46 && swing.flightMotorPeakN === 0, 'unpowered flight')
      assert.ok(Math.abs(swing.contactAfterApexMs) < 25, 'intercept near the apex')
      assert.ok(swing.peakSupportN < 2500, 'control the floor load through push-off and landing')
      assert.ok(swing.waistArcDeg > 45 && swing.wristRollArcDeg > 40, 'load and rotate into the shot')
      assert.ok(Math.abs(swing.peakSpeedOffsetMs) < 10, 'string bed peaks near impact')
      assert.ok(swing.followThroughMinMps > 2, 'no pause in the first part of the follow-through')
      assert.ok(swing.acrossMidlineM > 0.1, 'finish to the left of the pelvis')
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
  try {
    let lead = -Infinity
    let follow = -Infinity
    let last: number[] | undefined
    let landingSamples = 0
    let largestChange = 0
    for (const point of sim.run({ drill: 'smash', seed: 1 }, 120)) {
      const hit = point.contacts[0]
      if (!hit) {
        lead = Math.max(lead, d.xpos[guide] - d.xpos[shoulder])
        continue
      }
      const elapsed = d.time - hit.time
      if (elapsed < 0.01) follow = d.xpos[racket] - d.xpos[guide]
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
    assert.ok(lead > 0.07, 'guide wrist reaches above its shoulder before contact')
    assert.ok(follow > 0.45, 'guide arm folds while the racket arm extends overhead')
    assert.ok(landingSamples >= 29)
    assert.ok(largestChange < 7, 'no abrupt knee reversal in a single 120 Hz sample')
  } finally {
    sim.close()
  }
})
