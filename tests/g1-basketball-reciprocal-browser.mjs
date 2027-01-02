import assert from 'node:assert/strict'
import { withReciprocalPage } from './reciprocal-page.mjs'

await withReciprocalPage(async ({ page, exchange, finish }) => {
  const nominal = await exchange('nominal', '#exchange-start', [true, true])
  assert.ok(Math.abs(nominal.first.freeFlightS - 0.1) < 1e-6)
  assert.ok(Math.abs(nominal.second.freeFlightS - 0.112) < 1e-6)
  assert.ok(Math.abs(nominal.first.exclusiveReceiverDualHoldS - 2.896) < 1e-6)
  assert.ok(Math.abs(nominal.second.exclusiveReceiverDualHoldS - 2.914) < 1e-6)
  // An actual no-return-release baseline still performs the first pass;
  // the second gate must fail, not falsely display a second catch.
  await exchange('nominal', '#exchange-negative', [true, false])
  await exchange('stress-8000', '#exchange-start', [true, false])
  const repeat = await exchange('nominal', '#exchange-start', [true, true])
  assert.ok(Math.abs(repeat.second.freeFlightS - nominal.second.freeFlightS) < 1e-8)
  await page.screenshot({ path: '.cache/reciprocal-browser.png' })
  await finish()
  console.log('Reciprocal live browser, repeat, actual negative/stress, export and mobile all passed.')
})
