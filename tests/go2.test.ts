import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { Go2World, validateGo2Spec } from '../src/embodiments/go2'

test('Bundled Unitree asset hashes, named actuators and true torque-driven stand/crouch/return in MuJoCo WASM', async () => {
  const p = 'public/embodiments/go2'
  const spec = validateGo2Spec(JSON.parse(await readFile(p + '.json', 'utf8')))
  const xml = await readFile(p + '.xml')
  const glb = await readFile(p + '.glb')
  assert.equal(createHash('sha256').update(xml).digest('hex'), spec.xmlSha256)
  assert.equal(createHash('sha256').update(glb).digest('hex'), spec.glbSha256)
  assert.equal(glb.subarray(0, 4).toString(), 'glTF')
  const e = await load()
  const w = new Go2World(e, xml.toString('utf8'), spec)
  try {
    assert.equal(w.m.nu, 12)
    assert.equal(w.bodies.size, 13)
    assert.equal(w.footContacts, 4)
    assert.equal(w.time, 0)
    const initial = w.pose.z
    assert.ok(initial > 0.25 && initial < 0.27)
    let peakTilt = 0
    for (const _ of w.move('crouch')) {
      peakTilt = Math.max(peakTilt, w.pose.tilt)
      assert.ok(
        Array.from(w.d.ctrl as Float64Array).every(
          (v, i) => v >= spec.torqueMin[i] && v <= spec.torqueMax[i],
        ),
      )
    }
    const crouch = w.pose.z
    assert.equal(w.footContacts, 4)
    assert.ok(crouch < initial - 0.06 && crouch > 0.14)
    for (const _ of w.move('stand')) peakTilt = Math.max(peakTilt, w.pose.tilt)
    assert.equal(w.footContacts, 4)
    assert.ok(w.pose.z > 0.25 && w.pose.z < 0.27)
    assert.ok(Math.abs(w.pose.z - initial) < 0.015)
    assert.ok(peakTilt < 0.12)
    assert.ok(Math.abs(w.time - 4) < 1e-9)
    const before = w.time
    assert.throws(() => w.step(Array(12).fill(99)), /outside joint range/)
    assert.equal(w.time, before)
    console.log(
      JSON.stringify({
        standingHeight: initial,
        crouchedHeight: crouch,
        recoveredHeight: w.pose.z,
        peakTilt,
        feet: w.footContacts,
        simulatedSeconds: w.time,
      }),
    )
  } finally {
    w.dispose()
  }
  assert.throws(
    () => new Go2World(e, xml.toString('utf8'), { ...spec, jointNames: [...spec.jointNames].reverse() }),
    /actuator and joint names/,
  )
})
