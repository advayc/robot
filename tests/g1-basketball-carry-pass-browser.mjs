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
  async function play(scenario, selector) {
    await page.locator('#exchange-scenario').selectOption(scenario)
    await page.locator(selector).click()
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
        'actual physical browser trial timed out: ' + JSON.stringify(snapshot),
      )
      console.log('live physical progress', selector, snapshot.time)
      await new Promise((r) => setTimeout(r, 8000))
    }
    const download = page.waitForEvent('download')
    await page.locator('#exchange-export').click()
    const result = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    assert.equal(result.valid, true)
    assert.equal(result.ballRespawns, 0)
    evidence.push({ scenario, selector, result, wallMilliseconds: Date.now() - start })
    return result
  }
  assert.equal(await page.locator('#exchange-performance').getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('#exchange-render-pause').getAttribute('aria-pressed'), 'false')
  await page.locator('#exchange-performance').click()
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
  await page.locator('#exchange-length').selectOption('carry')
  assert.equal(await page.locator('#exchange-scenario option').count(), 41)
  assert.equal(await page.locator('#exchange-possession').isVisible(), true)
  assert.match(await page.locator('#exchange-start').innerText(), /possession/)
  assert.equal(await page.locator('#exchange-single').isVisible(), false)
  assert.match(await page.locator('#exchange-negative').innerText(), /No step/)
  await freeze()
  const r = await play('nominal', '#exchange-start')
  assert.equal(r.success, true)
  assert.equal(r.acquisition.success, true)
  assert.equal(r.acquisition.bilateralLoadedGroundedFractionLast200ms, 1)
  assert.ok(r.acquisition.finalPalmForcesN.every((f) => f > 3.9))
  assert.deepEqual(r.acquisition.finalPads, [8, 8])
  assert.equal(r.possession.success, true)
  assert.equal(r.possession.bothHandsFraction, 1)
  assert.equal(r.possession.ticks, 6300)
  assert.ok(Math.abs(r.possession.supportedSwingS - 0.31) < 1e-9)
  assert.ok(Math.abs(r.possession.swingFootAdvanceM - 0.05251544127662516) < 1e-6)
  assert.ok(Math.abs(r.possession.ballAdvanceM - 0.03779906755975243) < 1e-6)
  assert.equal(
    r.possession.floorTicks + r.possession.forbiddenTicks + r.possession.receiverContactTicks,
    0,
  )
  assert.deepEqual(r.possession.finalPads, [8, 8])
  assert.equal(r.first.success, true)
  assert.ok(Math.abs(r.first.startTimeS - 13.2) < 1e-8)
  assert.ok(Math.abs(r.first.freeFlightS - 0.056) < 1e-8)
  assert.ok(Math.abs(r.first.exclusiveReceiverDualHoldS - 2.834) < 1e-8)
  assert.deepEqual(r.first.finalPads, [8, 8])
  assert.equal(r.first.maxActuatorExcessNm, 0)
  assert.ok(Math.abs(r.elapsedSeconds - 18) < 1e-8)
  assert.equal(Number(await canvas.getAttribute('data-rendered-physical-time')), 0)
  await unfreeze()
  await mkdir('.cache', { recursive: true })
  await page.screenshot({ path: '.cache/carry-pass-success-browser.png' })
  await freeze()
  const noStep = await play('nominal', '#exchange-negative')
  assert.equal(noStep.acquisition.success, true)
  assert.equal(noStep.possession.success, false)
  assert.equal(noStep.possession.bothHandsFraction, 1)
  assert.ok(Math.abs(noStep.possession.swingFootAdvanceM) < 0.001)
  assert.equal(noStep.first, undefined)
  assert.equal(noStep.success, false)
  await unfreeze()
  await freeze()
  const noRelease = await play('nominal', '#exchange-carry-no-release')
  assert.equal(noRelease.acquisition.success, true)
  assert.equal(noRelease.possession.success, true)
  assert.equal(noRelease.first.success, false)
  assert.equal(noRelease.success, false)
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
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'mobile horizontal overflow',
  )
  assert.deepEqual(errors, [])
  await writeFile(
    '.cache/carry-pass-browser-proof.json',
    JSON.stringify(
      {
        passed: true,
        actualWorld: 'MuJoCo WASM in production browser',
        renderingPausedDuringPhysics: true,
        currentStateRedrawn: true,
        highQualityDefaultObserved: true,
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
    'Actual acquired possession, step+pass, no-step, no-release, wider reset, previous default, current-state redraw, export and mobile passed.',
  )
  await context.close()
} finally {
  await browser?.close()
  await server.close()
}
