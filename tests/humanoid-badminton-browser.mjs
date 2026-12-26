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
  const ctx = await browser.newContext({
    viewport: { width: 1100, height: 840 },
    reducedMotion: 'reduce',
  })
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return route.continue()
    errors.push(u.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.setDefaultTimeout(180000)
  await page.goto(url + 'arena/humanoid-badminton')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#arena-status').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
  const cv = page.locator('#gym-canvas')
  assert.equal(await cv.getAttribute('data-mapped-bodies'), '30')
  assert.equal(await cv.getAttribute('data-visual-triangles'), '393270')
  await page.waitForFunction(() => document.querySelector('.arena-diagram img')?.naturalWidth > 0)
  assert.equal(await page.locator('#gym-time-scale').textContent(), '1×')
  if (process.env.GYM_SCREENSHOT) await page.screenshot({ path: process.env.GYM_SCREENSHOT })
  await page.locator('#gym-shoot').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '1')
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await cv.getAttribute('data-active-contact'), 'true')
  assert.equal(await cv.getAttribute('data-upright'), 'true')
  assert.equal(await cv.getAttribute('data-foot-pads'), '8')
  assert.equal(await page.locator('#gym-time').textContent(), '4.60 s')
  await page.locator('#gym-serve').selectOption('3')
  await page.locator('#gym-command').fill('return the serve')
  await page.locator('#gym-command-run').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '2')
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await cv.getAttribute('data-scored'), 'false')
  assert.equal(await cv.getAttribute('data-upright'), 'true')
  await page.locator('#gym-camera-wide').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'G1 badminton research browser: real selected return, difficult miss, recovery, 1× clock, offline and mobile passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
