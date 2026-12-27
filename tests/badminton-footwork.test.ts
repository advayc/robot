import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { plant, SPLIT } from '../src/arena/side-on-badminton/footwork.js'
import { createRally } from '../src/arena/side-on-badminton/rally.js'

test('a forecourt lunge plants the racket foot last and releases it first on recovery', async () => {
  const engine = await load()
  const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
  const { m, d } = sim
  const [left, right] = ['left', 'right'].map(
    (leg) => 3 * engine.mj_name2id(m, engine.mjtObj.mjOBJ_GEOM.value, leg + '_foot4_collision0'),
  )
  const ankle = engine.mj_name2id(m, engine.mjtObj.mjOBJ_BODY.value, 'right_ankle_roll_link0')
  try {
    const net = [0.13, 0.69]
    const finish = plant(net[1], false, false)
    const approach = sim.steps([0, 0], net, 0, 0.89, undefined, SPLIT, finish)
    sim.feed([0, -4, 4], [0, -1, -1])
    d.qpos.set(approach[0][1])
    engine.mj_forward(m, d)
    sim.motions[0] = { path: approach }

    let toeDown = false
    let toeUp = false
    while (d.time < 0.96) {
      sim.step()
      if (d.time < 0.6 || d.geom_xpos[right + 2] < 0.035) continue
      const pitch = -d.xmat[9 * ankle + 6]
      if (pitch > 0.05) toeDown = true
      if (toeDown && pitch < -0.05) toeUp = true
      assert.ok(d.geom_xpos[left + 2] < 0.015, 'non-racket leg stays planted through the last step')
    }
    assert.ok(toeUp, 'racket foot rolls through the swing before touchdown')
    assert.ok(d.geom_xpos[right + 1] - d.geom_xpos[left + 1] > 0.17, 'staggered landing')

    const recovery = sim.steps(net, [-0.25, 0.07], d.time, d.time + 0.84, undefined, finish, SPLIT)
    assert.deepEqual(recovery[0][1], approach.at(-1)![1], 'the two trajectories share the same plant')
    sim.motions[0] = { path: recovery }
    const start = d.time
    while (d.time - start < 0.105) sim.step()
    assert.ok(d.geom_xpos[right + 2] > 0.04 && d.geom_xpos[left + 2] < 0.015)
    while (d.time - start < 0.92) sim.step()
    assert.ok(Math.hypot(d.qpos[0] + 0.25, d.qpos[1] - 0.07, d.qpos[2] - SPLIT[0]) < 0.003)
  } finally {
    sim.close()
  }
})
