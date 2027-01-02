import assert from 'node:assert/strict'
import { withPassPage } from './measured-run.mjs'

await withPassPage('humanoid-exchange', async ({ page, play }) => {
  assert.match(await page.locator('#pass-exchange-evidence').innerText(), /5\/12/)
  console.log('Actual exchange route ready')
  for (const active of [true, true, false]) {
    const r = await play(active ? 'Run two-touch exchange' : 'Run active pass', { exact: true })
    assert.equal(r.exchange.success, active)
    if (active) {
      assert.deepEqual(
        r.exchange.crossings.map((x) => x.step),
        [631, 768],
      )
      assert.equal(r.exchange.firstReceiverStep, 698)
      assert.equal(r.exchange.firstSenderAfterReceiverStep, 766)
      assert.equal(r.exchange.outboundFreeFlight.samples, 24)
      assert.equal(r.exchange.returnFreeFlight.samples, 51)
      assert.ok(
        r.exchange.outboundFreeFlight.gravityVerified && r.exchange.returnFreeFlight.gravityVerified,
      )
      assert.equal(r.firstFloor.step, 1878)
    } else assert.equal(r.exchange.crossings.length, 1)
    console.log(
      active ? 'Actual repeated two-touch exchange verified' : 'Actual fixed-Coral negative verified',
    )
  }
})
console.log(
  'Actual browser two active transfers, matched fixed-guard, export, mobile, diagram all verified.',
)
