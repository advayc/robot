// Exercise the real exported browser route, WASM physics and optional learned action.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview()
const url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  await context.route('**/*', (route) => {
    const request = new URL(route.request().url())
    if (request.origin === origin || ['data:', 'blob:'].includes(request.protocol))
      return route.continue()
    errors.push('External request: ' + request.href)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.setDefaultTimeout(90000)
  await page.goto(url + 'arena/basketball')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.equal(await page.locator('#arena-canvas').getAttribute('data-physics'), 'mujoco')
  assert.ok(Number(await page.locator('#arena-canvas').getAttribute('data-geoms')) >= 29)
  await page.waitForFunction(() => !document.querySelector('#arena-learned').disabled)
  await page.waitForFunction(() => document.querySelector('.arena-diagram img').naturalWidth > 0)
  assert.equal(await page.locator('a[href$="arena-shot.excalidraw"]').count(), 1)
  assert.equal(await page.locator('#arena-shots').textContent(), '0')
  // Deliberately weak physical shot: no fabricated scoring just for actuation.
  await page.locator('#arena-command').fill('shoot at 20% power')
  await page.locator('#arena-command-run').click()
  await page.waitForFunction(() => document.querySelector('#arena-shots').textContent === '1')
  await page.waitForFunction(() => !document.querySelector('#arena-shoot').disabled)
  assert.equal(await page.locator('#arena-makes').textContent(), '0')
  assert.match(await page.locator('#arena-history tr').first().textContent(), /Miss/)
  assert.equal(await page.locator('#arena-contact').textContent(), 'Yes')
  // The learned model is exercised at independent range settings, using exact
  // policy values (not a rounded slider or an analytic replacement).
  for (let i = 0; i < 3; i++) {
    const d = [2.21, 2.57, 2.96][i]
    await page.locator('#arena-command').fill('set distance to ' + d + ' m')
    await page.locator('#arena-command-run').click()
    assert.equal(await page.locator('#arena-distance-value').textContent(), d.toFixed(2) + ' m')
    await page.locator('#arena-learned').click()
    await page.waitForFunction(
      (n) => Number(document.querySelector('#arena-shots').textContent) === n,
      i + 2,
    )
    await page.waitForFunction(() => !document.querySelector('#arena-shoot').disabled)
    assert.equal(await page.locator('#arena-makes').textContent(), String(i + 1))
    assert.equal(
      await page.locator('#arena-history tr').first().getAttribute('data-controller'),
      'learned',
    )
    assert.equal(await page.locator('#arena-contact').textContent(), 'Yes')
    assert.ok(parseFloat(await page.locator('#arena-crossing').textContent()) <= 15.8)
  }
  assert.equal(await page.locator('#arena-points').textContent(), '6')
  await page.locator('#arena-reset').click()
  assert.equal(await page.locator('#arena-status').getAttribute('data-state'), 'ready')
  assert.equal(await page.locator('#arena-time').textContent(), '0.00 s')
  assert.equal(await page.locator('#arena-shots').textContent(), '4')
  await page.locator('#arena-command').fill('dunk')
  await page.locator('#arena-command-run').click()
  assert.match(await page.locator('#arena-feedback').textContent(), /Unsupported/)
  assert.equal(await page.locator('#arena-shots').textContent(), '4')
  await page.locator('#arena-slow').check()
  await page.locator('#arena-learned').click()
  await page.locator('#arena-pause').click()
  const pausedTime = await page.locator('#arena-time').textContent()
  await page.waitForTimeout(240)
  assert.equal(await page.locator('#arena-time').textContent(), pausedTime)
  await page.locator('#arena-reset').click()
  assert.equal(await page.locator('#arena-shots').textContent(), '4', 'aborted shot not scored')
  await page.locator('#arena-clear').click()
  assert.equal(await page.locator('#arena-shots').textContent(), '0')
  await page.locator('.theme').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  // Mobile route and control overflow.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(150)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.locator('#camera-side').click()
  assert.equal(await page.locator('#camera-side').getAttribute('aria-pressed'), 'true')
  await page.locator('#arena-slow').uncheck()
  if (process.env.ARENA_SCREENSHOT)
    await page.screenshot({ path: process.env.ARENA_SCREENSHOT, fullPage: true })
  assert.deepEqual(errors, [])
  console.log(
    'Arena real MuJoCo browser: weak shot miss, learned shots 3/3 at 2.21/2.57/2.96 m, contact and rim gates, scoreboard, pause, reset, coach, responsive theme, offline route passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
