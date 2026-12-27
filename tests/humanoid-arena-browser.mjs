import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const b = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const ctx = await b.newContext({
    viewport: { width: 1100, height: 840 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })
  await ctx.route('**/*', (route) => {
    const r = new URL(route.request().url())
    if (r.origin === origin || ['blob:', 'data:'].includes(r.protocol)) return route.continue()
    errors.push(r.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.setDefaultTimeout(180000)
  await page.goto(url + 'arena')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#arena-status').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
  const canvas = page.locator('#gym-canvas')
  assert.equal(await canvas.getAttribute('data-players'), '1')
  assert.equal(await canvas.getAttribute('data-mapped-bodies'), '30')
  assert.equal(await canvas.getAttribute('data-visual-triangles'), '393270')
  console.log('G1 geometry ready')
  await page.waitForFunction(() => document.querySelector('.arena-diagram img')?.naturalWidth > 0)
  assert.equal(await page.locator('a[href$="humanoid-arena-shot.excalidraw"]').count(), 1)
  if (process.env.GYM_SCREENSHOT) await page.screenshot({ path: process.env.GYM_SCREENSHOT })
  await page.locator('#gym-shoot').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '1')
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await page.locator('#gym-points').textContent(), '2')
  console.log('First real basket and recovery')
  assert.equal(await canvas.getAttribute('data-hand-contact'), 'true')
  assert.equal(await canvas.getAttribute('data-upright'), 'true')
  assert.equal(await canvas.getAttribute('data-foot-pads'), '8')
  assert.equal(await page.locator('#gym-rim').textContent(), 'Rim · 9.9 cm')
  await page.locator('#gym-command').fill('shoot the ball')
  await page.locator('#gym-command-run').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '2')
  assert.equal(await page.locator('#gym-makes').textContent(), '2')
  assert.equal(await page.locator('#gym-points').textContent(), '4')
  console.log('Second real basket and recovery')
  assert.equal(await canvas.getAttribute('data-upright'), 'true')
  assert.equal(await page.locator('#gym-time-scale').textContent(), '1×')
  await page.locator('#gym-slow').check()
  assert.equal(await page.locator('#gym-time-scale').textContent(), '½× slow')
  await page.locator('#gym-shoot').click()
  await page.locator('#gym-pause').click()
  const t = await page.locator('#gym-time').textContent()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#gym-time').textContent(), t)
  await page.locator('#gym-reset').click()
  assert.equal(await page.locator('#gym-shots').textContent(), '2')
  await page.locator('#gym-command').fill('play full basketball')
  await page.locator('#gym-command-run').click()
  assert.match(await page.locator('#gym-feedback').textContent(), /not enabled/)
  await page.locator('#gym-camera-close').click()
  assert.equal(await page.locator('#gym-camera-close').getAttribute('aria-pressed'), 'true')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('.research-breadcrumb a[href="/research#sports"]').click()
  await page.waitForURL(origin + '/research#sports')
  await page.locator('#sports a[href="/arena/basketball"]').click()
  await page.waitForURL(origin + '/arena/basketball')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  await page.locator('.research-breadcrumb a[href="/research#sports"]').click()
  await page.waitForURL(origin + '/research#sports')
  await page.locator('#sports a[href="/arena/badminton"]').click()
  await page.waitForURL(origin + '/arena/badminton')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  await page.locator('.research-breadcrumb a[href="/research#sports"]').click()
  await page.waitForURL(origin + '/research#sports')
  await page.locator('#sports a[href="/arena"]').click()
  await page.waitForURL(origin + '/arena')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.deepEqual(errors, [])
  console.log(
    'Humanoid Arena primary: all 30 exact G1 mesh links, 2/2 real basket + recovered stance, measured 8 pads, pause/reset/unsupported coach, mobile and offline benchmark navigation passed.',
  )
} finally {
  await b.close()
  await server.close()
}
