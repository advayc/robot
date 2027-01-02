import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { LOWER_DOF, PLAYER_DOF } from '../src/arena/side-on-badminton/footwork.js'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { groundedStroke } from '../src/arena/side-on-badminton/strokes.js'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')

test('the swing planner gets the full forward racket pose without solving probe dynamics', async (t) => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const reference = new engine.MjData(sim.m)
  try {
    sim.feed([0, -4, 4], [0, -1, -1])
    const live = sim.d.qpos.slice()
    reference.qpos.set(live)
    const forward = t.mock.method(engine, 'mj_forward')
    const smash = sim.plan([0.155, -0.74, 1.702], [0.02, 0.015, 9], true)
    const clear = sim.plan([0.205, -0.8, 1.465], [0.1, 0.51, 4.8])
    assert.equal(forward.mock.callCount(), 0)
    forward.mock.restore()
    for (const q of [smash.q, clear.q, smash.q]) {
      reference.qpos.set(q, LOWER_DOF)
      engine.mj_forward(sim.m, reference)
      assert.deepEqual(sim.kinematics(q), [...sim.center(reference), ...sim.axis(reference)])
    }
    assert.deepEqual(sim.d.qpos, live)
  } finally {
    reference.delete()
    sim.close()
  }
})

test('grounded preparation preserves the solved trajectory throughout string contact', async () => {
  const sim = createRally(await load(), xml)
  try {
    const motion = sim.plan([0.205, -0.8, 1.465], [0.1, 0.51, 4.8])
    const guard = motion.keys[0][1]
    const zero = motion.keys[0][2]
    const initial = structuredClone([guard, zero])
    sim.motions[0] = { keys: motion.keys, hit: 1 }
    const contact = () =>
      [-0.02, -0.008, 0, 0.011, 0.02].flatMap((t) => {
        sim.target(0, 1 + t)
        return [sim.goal, sim.vel, sim.acc].flatMap((values) =>
          Array.from(values.slice(LOWER_DOF, PLAYER_DOF)),
        )
      })
    const expected = contact()
    groundedStroke(motion, 'clear')
    const actual = contact()
    for (const [j, x] of expected.entries()) assert.ok(Math.abs(actual[j] - x) < 1e-8)
    assert.deepEqual([guard, zero], initial)
  } finally {
    sim.close()
  }
})

test('standing overheads lead with the free hand and recover wider than a net touch', async () => {
  const engine = await load()
  const sim = createRally(engine, xml)
  const { m, d } = sim
  const height = (joint: string) =>
    3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, joint + '_link0') + 2
  const wrist = height('left_wrist_yaw')
  const shoulder = height('left_shoulder_pitch')
  try {
    for (const drill of ['net', 'clear', 'drop'] as const) {
      let lead = -Infinity,
        sweep = 0
      for (const frame of sim.run({ drill, seed: 1 }, 120)) {
        for (let j = LOWER_DOF; j < PLAYER_DOF; j++) {
          assert.ok(d.qpos[j] >= m.jnt_range[j * 2] && d.qpos[j] <= m.jnt_range[j * 2 + 1])
          assert.ok(Math.abs(d.qvel[j]) < 20, drill + ' whipped joint ' + j)
        }
        const hit = frame.contacts[0]
        if (!hit) lead = Math.max(lead, d.xpos[wrist] - d.xpos[shoulder])
        else if (d.time - hit.time < 0.45) sweep = Math.max(sweep, hit.position[0] - sim.center(d)[0])
      }
      if (drill === 'net') assert.ok(sweep < 0.22)
      else {
        assert.ok(lead > 0.08, drill + ' must raise the guide hand above the shoulder')
        assert.ok(sweep > 0.24, drill + ' must swing through the shuttle across the body')
      }
    }
  } finally {
    sim.close()
  }
})
