import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { withReciprocalPage } from './reciprocal-page.mjs'

await withReciprocalPage(async ({ page, errors, trial }) => {
  async function play(scenario, button, expected, firstExpected, secondExpected) {
    const { result } = await trial(scenario, button)
    assert.equal(result.success, expected)
    assert.equal(result.first.success, firstExpected)
    assert.equal(result.second?.success, secondExpected)
    if (expected && secondExpected) {
      assert.ok(result.first.freeFlightS >= 0.02 && result.second.freeFlightS >= 0.02)
      assert.ok(
        result.first.exclusiveReceiverDualHoldS >= 0.5 && result.second.exclusiveReceiverDualHoldS >= 0.5,
      )
      assert.equal(result.first.floorContactTicks + result.second.floorContactTicks, 0)
      assert.equal(result.first.forbiddenContactTicks + result.second.forbiddenContactTicks, 0)
      assert.ok(Math.abs(result.elapsedSeconds - 10.4) < 1e-6)
      assert.deepEqual(result.second.finalPads, [8, 8])
    }
    console.log(
      'Actual route',
      scenario,
      button,
      'success',
      result.success,
      'physical elapsed',
      result.elapsedSeconds,
    )
    return result
  }
  const nominal = await play('nominal', '#exchange-start', true, true, true)
  assert.ok(Math.abs(nominal.first.freeFlightS - 0.1) < 1e-6)
  assert.ok(Math.abs(nominal.second.freeFlightS - 0.112) < 1e-6)
  assert.ok(Math.abs(nominal.first.exclusiveReceiverDualHoldS - 2.896) < 1e-6)
  assert.ok(Math.abs(nominal.second.exclusiveReceiverDualHoldS - 2.914) < 1e-6)
  // An actual no-return-release baseline still performs the first pass;
  // the second gate must fail, not falsely display a second catch.
  await play('nominal', '#exchange-negative', false, true, false)
  await play('stress-8000', '#exchange-start', false, true, false)
  const repeat = await play('nominal', '#exchange-start', true, true, true)
  assert.ok(Math.abs(repeat.second.freeFlightS - nominal.second.freeFlightS) < 1e-8)
  await mkdir('.cache', { recursive: true })
  await page.screenshot({ path: '.cache/reciprocal-browser.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'mobile horizontal overflow',
  )
  assert.deepEqual(errors, [])
  console.log('Reciprocal live browser, repeat, actual negative/stress, export and mobile all passed.')
})
