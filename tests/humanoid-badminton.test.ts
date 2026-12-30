import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { verifyBadmintonContract } from '../src/arena/humanoid-badminton/contract'
import { HumanoidBadmintonWorld } from '../src/arena/humanoid-badminton/world'

test('badminton blends from the swing to the specified recovery target', async () => {
  const xml = readFileSync('public/arena/g1-badminton.xml')
  const raw = JSON.parse(readFileSync('public/arena/g1-badminton.json', 'utf8'))
  raw.controller.recoveryCtrl[0] = -0.14
  const spec = await verifyBadmintonContract(raw, xml)
  const world = new HumanoidBadmintonWorld(await load(), xml.toString(), spec)
  try {
    assert.equal(world.d.ctrl[0], spec.initial.ctrl[0])
    const c = spec.controller
    while (!world.finished && world.time < c.recoveryStartSeconds) world.step()
    world.step()
    assert.equal(world.d.ctrl[0], c.swingCtrl[0])
    while (!world.finished) world.step()
    assert.deepEqual(Array.from(world.d.ctrl), c.recoveryCtrl)
  } finally {
    world.dispose()
  }
})
