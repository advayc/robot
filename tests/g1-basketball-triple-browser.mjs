import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { enablePerformanceView, withReciprocalPage } from './reciprocal-page.mjs'

await withReciprocalPage(async ({ page, canvas, exchange, freeze, unfreeze, finish }) => {
  const evidence = []
  const play = (scenario, button, transfers) => exchange(scenario, button, transfers, evidence)
  const focused = process.env.TRIPLE_FOCUS === '1'
  await enablePerformanceView(page)
  const nominal = focused ? null : await play('nominal', '#exchange-start', [true, true])
  if (nominal) assert.ok(Math.abs(nominal.elapsedSeconds - 10.4) < 1e-6)
  await page.locator('#exchange-length').selectOption('three')
  assert.equal(await page.locator('#exchange-scenario option').count(), 41)
  assert.match(await page.locator('#exchange-start').innerText(), /three/)
  await freeze()
  const triple = await play('nominal', '#exchange-start', [true, true, true])
  assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
  assert.equal(Number(await canvas.getAttribute('data-rendered-physical-time')), 0)
  await unfreeze()
  assert.ok(Math.abs(triple.third.freeFlightS - 0.094) < 1e-6)
  assert.ok(Math.abs(triple.third.exclusiveReceiverDualHoldS - 2.9) < 1e-6)
  assert.deepEqual(triple.third.finalPads, [8, 8])
  assert.equal(triple.third.maxActuatorExcessNm, 0)
  assert.equal(triple.third.floorContactTicks + triple.third.forbiddenContactTicks, 0)
  assert.ok(triple.third.finalPalmForcesN.every((f) => f > 0.05))
  await page.screenshot({ path: '.cache/triple-success-browser.png' })
  await freeze()
  await play('nominal', '#exchange-negative', [true, true, false])
  assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
  await unfreeze()
  await page.screenshot({ path: '.cache/triple-negative-browser.png' })
  if (!focused) {
    const bank = JSON.parse(
      await readFile(new URL('../public/arena/g1-basketball-triple-cases.json', import.meta.url), 'utf8'),
    )
    const stress = bank.scenarios.find((s) => s.stress && s.expectedExchange && !s.expectedTriple)
    assert.ok(stress)
    await play(stress.id, '#exchange-start', [true, true, false])
    await page.locator('#exchange-length').selectOption('two')
    const repeat = await play('nominal', '#exchange-start', [true, true])
    assert.deepEqual(repeat, nominal)
  } else {
    await page.locator('#exchange-length').selectOption('two')
    assert.equal(await page.locator('#exchange-count').innerText(), '0 / 2')
  }
  await page.screenshot({ path: '.cache/triple-browser.png' })
  await finish('.cache/triple-browser-proof.json', {
    performanceView: true,
    resumedCurrentPhysicalState: true,
    focused,
    evidence,
  })
  console.log(
    focused
      ? 'Focused actual triple and third negative, live metrics, current-state redraw, export, default selector and mobile passed.'
      : 'Three-transfer live browser, default exact repeat, actual third negative/stress, export and mobile all passed.',
  )
})
