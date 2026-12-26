import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { PairedPassWorld, contractFrom } from '../src/humanoid-pass/world'
import { sha } from '../src/humanoid-defense/world'
test('active paired G1 pass and no-swing negative are real solver outcomes', async () => {
  const bytes = (name: string) => readFileSync('public/' + name)
  const spec = JSON.parse(bytes('embodiments/g1.json').toString()),
    xml = bytes('humanoid-pass/court.xml'),
    hull = bytes('embodiments/g1-hand-contact-hulls.json'),
    raw = bytes('humanoid-pass/contract.json'),
    report = JSON.parse(bytes('humanoid-pass/report.json').toString())
  const parsed = JSON.parse(raw.toString()),
    c = await contractFrom(xml, parsed, spec, hull)
  assert.equal(await sha(raw), report.contractFileSha256)
  await assert.rejects(() => contractFrom(xml, { ...parsed, steps: 123 }, spec, hull))
  const w = new PairedPassWorld(await load(), xml.toString(), spec, c)
  try {
    const drop = w.probeFloor(),
      nativeDrop = report.physicsProbes.floorRebound
    assert.ok(drop.matchedNominalSpec)
    assert.equal(drop.firstContactStep, nativeDrop.firstContactStep)
    assert.equal(drop.lastContactStep, nativeDrop.lastContactStep)
    assert.ok(Math.abs(drop.reboundM - nativeDrop.reboundM) < 1e-5)
    assert.ok(Math.abs(drop.peakSampledNormalForceN - nativeDrop.peakSampledNormalForceN) < 0.1)
    console.log(JSON.stringify({ drop }))
    for (const active of [true, true, false]) {
      w.reset(active)
      for (let i = 0; i < c.steps; i++) w.step()
      const r = w.report(),
        native = active ? report.nominal : report.negativeNoSwing
      assert.equal(r.success, active)
      assert.ok(r.recovered)
      assert.deepEqual(r.minFeet, [2, 2])
      assert.deepEqual(r.endPads, [8, 8])
      assert.equal(r.crossing?.step, native.crossing?.step)
      assert.equal(r.lastSenderStep, native.lastSenderStep)
      if (active) {
        assert.ok(r.freeFlight?.gravityVerified)
        assert.ok(Math.abs(r.freeFlight!.accelerationMps2 + 9.81) < 0.02)
      }
      assert.deepEqual(r.receiverHands, native.receiverHands)
      assert.equal(r.firstFloor?.step, native.firstFloor.step)
      assert.deepEqual(Object.keys(r.firstContacts).sort(), Object.keys(native.firstContacts).sort())
      assert.ok(r.endPelvisHeightM.every((v, i) => Math.abs(v - native.endPelvisHeightM[i]) < 1e-5))
      console.log(JSON.stringify(r))
    }
  } finally {
    w.dispose()
  }
})
