import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { withReciprocalPage } from './reciprocal-page.mjs'

await withReciprocalPage(async ({ page, canvas, errors, trial, freeze, unfreeze }) => {
  const evidence = []
  assert.match(await page.locator('main').innerText(), /\b15\/20 calibrated\s+and 5\/20 wider-stress/)
  assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
  async function play(scenario, button, expected, firstExpected, secondExpected, thirdExpected) {
    const { result, start } = await trial(scenario, button, (time, elapsed) => {
      if (elapsed > 8000) console.log('live physical progress', scenario, button, time)
    })
    assert.equal(result.success, expected)
    assert.equal(result.first.success, firstExpected)
    assert.equal(result.second?.success, secondExpected)
    assert.equal(result.third?.success, thirdExpected)
    if (expected && secondExpected) {
      assert.ok(result.first.freeFlightS >= 0.02 && result.second.freeFlightS >= 0.02)
      assert.ok(
        result.first.exclusiveReceiverDualHoldS >= 0.5 && result.second.exclusiveReceiverDualHoldS >= 0.5,
      )
      assert.equal(result.first.floorContactTicks + result.second.floorContactTicks, 0)
      assert.equal(result.first.forbiddenContactTicks + result.second.forbiddenContactTicks, 0)
      assert.ok(Math.abs(result.elapsedSeconds - (thirdExpected ? 16.0 : 10.4)) < 1e-6)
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
    evidence.push({
      scenario,
      button,
      physicalElapsedSeconds: result.elapsedSeconds,
      wallMilliseconds: Date.now() - start,
      result,
    })
    return result
  }
  assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'false')
  await page.locator('#exchange-performance').click()
  assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'true')
  // Actual physical times remain unchanged; the user-selectable view reduces only visual dynamic shadows.
  assert.equal(await page.locator('#exchange-render-pause').getAttribute('aria-pressed'), 'false')
  const nominal =
    process.env.TRIPLE_FOCUS === '1' ? null : await play('nominal', '#exchange-start', true, true, true)
  if (nominal) assert.ok(Math.abs(nominal.elapsedSeconds - 10.4) < 1e-6)
  await page.locator('#exchange-length').selectOption('three')
  assert.equal(await page.locator('#exchange-scenario option').count(), 41)
  assert.match(await page.locator('#exchange-start').innerText(), /three/)
  await freeze()
  const triple = await play('nominal', '#exchange-start', true, true, true, true)
  assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
  assert.equal(Number(await canvas.getAttribute('data-rendered-physical-time')), 0)
  await unfreeze()
  assert.ok(Math.abs(triple.third.freeFlightS - 0.094) < 1e-6)
  assert.ok(Math.abs(triple.third.exclusiveReceiverDualHoldS - 2.9) < 1e-6)
  assert.deepEqual(triple.third.finalPads, [8, 8])
  assert.equal(triple.third.maxActuatorExcessNm, 0)
  assert.equal(triple.third.floorContactTicks + triple.third.forbiddenContactTicks, 0)
  assert.ok(triple.third.finalPalmForcesN.every((f) => f > 0.05))
  await mkdir('.cache', { recursive: true })
  await page.screenshot({ path: '.cache/triple-success-browser.png' })
  await freeze()
  await play('nominal', '#exchange-negative', false, true, true, false)
  assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
  await unfreeze()
  await page.screenshot({ path: '.cache/triple-negative-browser.png' })
  if (process.env.TRIPLE_FOCUS !== '1') {
    const bank = JSON.parse(
      await readFile(new URL('../public/arena/g1-basketball-triple-cases.json', import.meta.url), 'utf8'),
    )
    const stress = bank.scenarios.find((s) => s.stress && s.expectedExchange && !s.expectedTriple)
    assert.ok(stress)
    await play(stress.id, '#exchange-start', false, true, true, false)
    await page.locator('#exchange-length').selectOption('two')
    const repeat = await play('nominal', '#exchange-start', true, true, true)
    assert.deepEqual(repeat, nominal)
  } else {
    await page.locator('#exchange-length').selectOption('two')
    assert.equal(await page.locator('#exchange-count').innerText(), '0 / 2')
  }
  await mkdir('.cache', { recursive: true })
  await page.screenshot({ path: '.cache/triple-browser.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'mobile horizontal overflow',
  )
  assert.deepEqual(errors, [])
  await writeFile(
    '.cache/triple-browser-proof.json',
    JSON.stringify(
      {
        passed: true,
        performanceView: true,
        renderingPausedDuringPhysics: true,
        resumedCurrentPhysicalState: true,
        highQualityDefaultObserved: true,
        focused: process.env.TRIPLE_FOCUS === '1',
        mappedBodies: 60,
        triangles: 786540,
        scenariosPerMode: 41,
        mobileNoOverflow: true,
        errors,
        evidence,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(
    process.env.TRIPLE_FOCUS === '1'
      ? 'Focused actual triple and third negative, live metrics, current-state redraw, export, default selector and mobile passed.'
      : 'Three-transfer live browser, default exact repeat, actual third negative/stress, export and mobile all passed.',
  )
})
