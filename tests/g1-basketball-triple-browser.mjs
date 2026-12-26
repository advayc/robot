import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const context = await browser.newContext({
    viewport: { width: 1100, height: 800 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    acceptDownloads: true,
  })
  const errors = []
  const evidence = []
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['data:', 'blob:'].includes(u.protocol)) return r.continue()
    errors.push('Unexpected external URL ' + u.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(240000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const state = (s) =>
    page.waitForFunction((s) => document.querySelector('#arena-status')?.dataset.state === s, s, {
      polling: 250,
      timeout: 240000,
    })
  await page.goto(url + 'arena/reciprocal')
  await state('ready')
  const canvas = page.locator('#gym-canvas')
  assert.equal(await canvas.getAttribute('data-mapped-bodies'), '60')
  assert.equal(await canvas.getAttribute('data-players'), '2')
  assert.equal(await canvas.getAttribute('data-visual-triangles'), '786540')
  assert.equal(await page.locator('#exchange-scenario option').count(), 41)
  assert.match(await page.locator('main').innerText(), /19\/20/)
  assert.match(await page.locator('main').innerText(), /9\/20/)
  assert.match(await page.locator('main').innerText(), /15\/20/)
  assert.match(await page.locator('main').innerText(), /5\/20/)
  assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
  assert.match(await page.locator('main').innerText(), /not a complete basketball match/)
  console.log('Actual reciprocal route ready: two G1 CAD bodies, 60 real bindings, 41 reset cases')
  async function play(scenario, button, expected, firstExpected, secondExpected, thirdExpected) {
    await page.locator('#exchange-scenario').selectOption(scenario)
    await page.locator(button).click()
    const start = Date.now()
    while (true) {
      const snapshot = await page.evaluate(() => ({
        status: document.querySelector('#arena-status')?.getAttribute('data-state'),
        time: document.querySelector('#gym-canvas')?.getAttribute('data-physical-time'),
        error: document.querySelector('#gym-error')?.textContent,
      }))
      if (snapshot.status === 'done') break
      assert.notEqual(snapshot.status, 'error', snapshot.error || 'runtime error')
      assert.ok(
        Date.now() - start < 360000,
        'physical browser trial timed out: ' + JSON.stringify(snapshot),
      )
      if (Date.now() - start > 8000)
        console.log('live physical progress', scenario, button, snapshot.time)
      await new Promise((resolve) => setTimeout(resolve, 8000))
    }
    const download = page.waitForEvent('download')
    await page.locator('#exchange-export').click()
    const result = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    assert.equal(result.success, expected)
    assert.equal(result.first.success, firstExpected)
    assert.equal(result.second?.success, secondExpected)
    assert.equal(result.third?.success, thirdExpected)
    assert.equal(result.ballRespawns, 0)
    assert.equal(result.valid, true)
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
  const freeze = async () => {
    await page.locator('#exchange-render-pause').click()
    assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
    assert.equal(await page.locator('#exchange-view-status').isVisible(), true)
  }
  const unfreeze = async () => {
    await page.locator('#exchange-render-pause').click()
    assert.equal(await canvas.getAttribute('data-rendering-paused'), 'false')
    await page.waitForFunction(() => {
      const c = document.querySelector('#gym-canvas')
      return c?.getAttribute('data-rendered-physical-time') === c?.getAttribute('data-physical-time')
    })
  }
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
  await context.close()
} finally {
  await browser?.close()
  await server.close()
}
