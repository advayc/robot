// Real exported route, actual model physics, exact learned policy and offline navigation.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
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
    const r = new URL(route.request().url())
    if (r.origin === origin || ['data:', 'blob:'].includes(r.protocol)) return route.continue()
    errors.push(r.href)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.setDefaultTimeout(90000)
  await page.goto(url + 'arena/basketball')
  await page.locator('.research-breadcrumb a[href="/research#sports"]').click()
  await page.waitForURL(origin + '/research#sports')
  await page.locator('#sports a[href="/arena/badminton"]').click()
  await page.waitForURL(origin + '/arena/badminton')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.equal(await page.locator('#arena-canvas').getAttribute('data-physics'), 'mujoco')
  assert.ok(Number(await page.locator('#arena-canvas').getAttribute('data-geoms')) >= 10)
  await page.waitForFunction(() => !document.querySelector('#arena-learned').disabled)
  await page.waitForFunction(() => document.querySelector('.arena-diagram img').naturalWidth > 0)
  assert.equal(await page.locator('a[href$="badminton-return.excalidraw"]').count(), 1)
  const coach = async (text) => {
    await page.locator('#arena-command').fill(text)
    await page.locator('#arena-command-run').click()
  }
  const finish = async (n) => {
    await page.waitForFunction((n) => Number(document.querySelector('#arena-shots').textContent) === n, n)
    await page.waitForFunction(() => !document.querySelector('#arena-shoot').disabled)
  }
  // Native fixtures prove physically active strike vs passive and missed contact.
  for (const c of [
    'set speed to 9 m/s',
    'set serve height to 2.9 m',
    'set racket height to 1.45 m',
    'set stroke delay to 0.42 s',
  ])
    await coach(c)
  await page.locator('#arena-shoot').click()
  await finish(1)
  assert.equal(await page.locator('#arena-makes').textContent(), '0')
  assert.equal(await page.locator('#arena-contact').textContent(), '—')
  for (const c of ['set serve height to 2.7 m', 'set racket height to 2.3 m']) await coach(c)
  await page.locator('#arena-shoot').click()
  await finish(2)
  assert.equal(await page.locator('#arena-makes').textContent(), '0')
  assert.equal(await page.locator('#arena-contact').textContent(), 'Passive')
  for (const c of ['set speed to 6 m/s', 'set racket height to 1.85 m', 'set stroke delay to 0.255 s'])
    await coach(c)
  await coach('return')
  await finish(3)
  assert.equal(await page.locator('#arena-makes').textContent(), '1')
  assert.equal(await page.locator('#arena-contact').textContent(), 'Active')
  assert.equal(await page.locator('#arena-landing').textContent(), '1.64 m')
  // Choose observed contexts from native holdout, but execute exact browser
  // policy and score the physical outcomes independently.
  let idx = 3
  for (const [speed, height] of [
    [7.5, 2.7],
    [6.5, 2.65],
    [8.5, 2.8],
  ]) {
    await coach('set speed to ' + speed + ' m/s')
    await coach('set serve height to ' + height + ' m')
    await page.locator('#arena-learned').click()
    await finish(++idx)
    assert.equal(
      await page.locator('#arena-history tr').first().getAttribute('data-controller'),
      'learned',
    )
    assert.equal(await page.locator('#arena-contact').textContent(), 'Active')
    assert.equal(await page.locator('#arena-history tr').first().getAttribute('data-made'), 'true')
    assert.ok(parseFloat(await page.locator('#arena-crossing').textContent()) > 0)
    assert.ok(parseFloat(await page.locator('#arena-landing').textContent()) >= 0.05)
  }
  assert.equal(await page.locator('#arena-makes').textContent(), '4')
  await page.locator('#arena-slow').check()
  await page.locator('#arena-learned').click()
  await page.locator('#arena-pause').click()
  const t = await page.locator('#arena-time').textContent()
  await page.waitForTimeout(250)
  assert.equal(await page.locator('#arena-time').textContent(), t)
  await page.locator('#arena-reset').click()
  assert.equal(await page.locator('#arena-shots').textContent(), '6')
  assert.equal(await page.locator('#arena-time').textContent(), '0.00 s')
  await coach('smash')
  assert.match(await page.locator('#arena-feedback').textContent(), /Unsupported/)
  await page.locator('.theme').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('#camera-side').click()
  if (process.env.BADMINTON_SCREENSHOT)
    await page.screenshot({ path: process.env.BADMINTON_SCREENSHOT, fullPage: true })
  await page.locator('#arena-clear').click()
  assert.equal(await page.locator('#arena-shots').textContent(), '0')
  await page.locator('.research-breadcrumb a[href="/research#sports"]').click()
  await page.waitForURL(origin + '/research#sports')
  await page.locator('#sports a[href="/arena/basketball"]').click()
  await page.waitForURL(origin + '/arena/basketball')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.deepEqual(errors, [])
  console.log(
    'Badminton: real no-contact and passive misses, manual active legal return, learned 3/3, repeated WASM resets, mobile, scoring, coach, pause, offline sport navigation passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
