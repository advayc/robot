import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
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
  assert.match(await page.locator('main').innerText(), /not a complete basketball match/)
  console.log('Actual reciprocal route ready: two G1 CAD bodies, 60 real bindings, 41 reset cases')
  async function play(scenario, button, expected, firstExpected, secondExpected) {
    await page.locator('#exchange-scenario').selectOption(scenario)
    await page.locator(button).click()
    await state('done')
    const download = page.waitForEvent('download')
    await page.locator('#exchange-export').click()
    const result = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    assert.equal(result.success, expected)
    assert.equal(result.first.success, firstExpected)
    assert.equal(result.second?.success, secondExpected)
    assert.equal(result.ballRespawns, 0)
    assert.equal(result.valid, true)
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
  await context.close()
} finally {
  await browser?.close()
  await server.close()
}
