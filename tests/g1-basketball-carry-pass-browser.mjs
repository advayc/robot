import assert from 'node:assert/strict'
import { assertCarryPass, assertNoStep, assertNoRelease } from './carry-pass-checks.mjs'
import { enablePerformanceView, withReciprocalPage } from './reciprocal-page.mjs'

await withReciprocalPage(async ({ page, canvas, trial, freeze, unfreeze, finish }) => {
  const evidence = []
  async function play(scenario, selector) {
    const { result, start } = await trial(scenario, selector, (time) => {
      console.log('live physical progress', selector, time)
    })
    evidence.push({ scenario, selector, result, wallMilliseconds: Date.now() - start })
    return result
  }
  await enablePerformanceView(page)
  await page.locator('#exchange-length').selectOption('carry')
  assert.equal(await page.locator('#exchange-scenario option').count(), 41)
  assert.equal(await page.locator('#exchange-possession').isVisible(), true)
  assert.match(await page.locator('#exchange-start').innerText(), /possession/)
  assert.equal(await page.locator('#exchange-single').isVisible(), false)
  assert.match(await page.locator('#exchange-negative').innerText(), /No step/)
  await freeze()
  const r = await play('nominal', '#exchange-start')
  assertCarryPass(r)
  assert.equal(Number(await canvas.getAttribute('data-rendered-physical-time')), 0)
  await unfreeze()
  await page.screenshot({ path: '.cache/carry-pass-success-browser.png' })
  await freeze()
  const noStep = await play('nominal', '#exchange-negative')
  assertNoStep(noStep)
  await unfreeze()
  await freeze()
  const noRelease = await play('nominal', '#exchange-carry-no-release')
  assertNoRelease(noRelease)
  await unfreeze()
  await page.screenshot({ path: '.cache/carry-pass-negative-browser.png' })
  await freeze()
  const stress = await play('carry-stress-2200', '#exchange-start')
  assert.equal(stress.success, true)
  assert.equal(stress.acquisition.success, true)
  assert.equal(stress.possession.success, true)
  assert.equal(stress.possession.bothHandsFraction, 1)
  assert.equal(stress.first.success, true)
  assert.ok(Math.abs(stress.elapsedSeconds - 18) < 1e-8)
  await unfreeze()
  await page.locator('#exchange-length').selectOption('two')
  await freeze()
  const defaultTwo = await play('nominal', '#exchange-start')
  assert.equal(defaultTwo.success, true)
  assert.equal(defaultTwo.first.success, true)
  assert.equal(defaultTwo.second.success, true)
  assert.equal(defaultTwo.acquisition, undefined)
  assert.equal(defaultTwo.possession, undefined)
  assert.ok(Math.abs(defaultTwo.elapsedSeconds - 10.4) < 1e-8)
  await unfreeze()
  await page.locator('#exchange-reset').click()
  assert.equal(await page.locator('#exchange-possession').isVisible(), false)
  assert.equal(await page.locator('#exchange-count').innerText(), '0 / 2')
  await finish('.cache/carry-pass-browser-proof.json', {
    actualWorld: 'MuJoCo WASM in production browser',
    currentStateRedrawn: true,
    evidence,
  })
  console.log(
    'Actual acquired possession, step+pass, no-step, no-release, wider reset, previous default, current-state redraw, export and mobile passed.',
  )
})
