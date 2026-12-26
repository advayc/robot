import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { PairedPassWorld, contractFrom } from '../src/humanoid-pass/world'
import { sha } from '../src/humanoid-defense/world'
test('two active articulated G1 transfers over the calibrated volleyball net with two physical free flights', async () => {
  const bytes = (p: string) => readFileSync('public/' + p)
  const spec = JSON.parse(bytes('embodiments/g1.json').toString()),
    xml = bytes('humanoid-pass/court.xml'),
    raw = bytes('humanoid-pass/contract.json')
  const report = JSON.parse(bytes('humanoid-pass/exchange.json').toString()),
    c = await contractFrom(
      xml,
      JSON.parse(raw.toString()),
      spec,
      bytes('embodiments/g1-hand-contact-hulls.json'),
    )
  assert.equal(report.baseContractSha256, await sha(raw))
  assert.equal(report.modelSha256, c.modelSha256)
  const w = new PairedPassWorld(await load(), xml.toString(), spec, c)
  try {
    for (const active of [true, true, false]) {
      w.reset(true, active)
      while (!w.finished) w.step()
      const r = w.report(),
        x = r.exchange,
        native = active ? report.nominal : report.negativeNoReceiverSwing
      assert.equal(x.success, active)
      assert.ok(r.recovered)
      assert.deepEqual(r.minFeet, [2, 2])
      assert.deepEqual(r.endPads, [8, 8])
      assert.deepEqual(
        x.crossings.map((e) => [e.step, e.direction, e.clean]),
        native.crossings.map((e: { step: number; direction: string; clear: boolean }) => [
          e.step,
          e.direction,
          e.clear,
        ]),
      )
      assert.equal(x.firstReceiverStep, native.firstReceiverStep)
      if (active) {
        assert.equal(x.lastSenderBeforeReceiverStep, native.lastSenderBeforeReceiverStep)
        assert.equal(x.lastReceiverBeforeSenderStep, native.lastReceiverBeforeSenderStep)
        assert.equal(x.firstSenderAfterReceiverStep, native.firstSenderAfterReceiverStep)
        assert.ok(x.outboundFreeFlight?.gravityVerified)
        assert.ok(x.returnFreeFlight?.gravityVerified)
        assert.equal(x.returnFreeFlight?.samples, 51)
        assert.equal(x.outboundFreeFlight?.samples, 24)
      }
      assert.equal(r.firstFloor?.step, native.firstFloor.step)
      console.log(JSON.stringify({ exchange: x, firstFloor: r.firstFloor, height: r.endPelvisHeightM }))
    }
  } finally {
    w.dispose()
  }
})
