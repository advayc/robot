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
  await page.goto(url + 'arena?mode=shot')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#arena-status').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
  const canvas = page.locator('#gym-canvas')
  assert.ok(await canvas.isVisible())
  assert.ok(await page.locator('#match').isHidden())
  assert.ok(await page.locator('#gym-coach').isHidden())
  assert.equal(await canvas.getAttribute('data-controller'), 'trained')
  assert.equal(await canvas.getAttribute('data-players'), '1')
  assert.equal(await canvas.getAttribute('data-mapped-bodies'), '30')
  assert.equal(await canvas.getAttribute('data-hoop-height'), '3.05')
  assert.equal(await canvas.getAttribute('data-shot-distance'), '1.75')
  assert.equal(await canvas.getAttribute('data-ball-diameter'), '0.24')
  assert.equal(await page.locator('#gym-contact').textContent(), 'Hands · Both')
  await page.locator('#shot-help img').evaluate((img) => img.decode())
  assert.ok(await page.locator('#gym-replay').isDisabled())
  await page.locator('#gym-camera-grip').click()
  assert.equal(await canvas.getAttribute('data-camera'), 'grip')
  await page.locator('#gym-trail').check()
  await page.locator('#gym-shoot').click()
  await page.locator('#gym-pause').click()
  const pausedShot = await canvas.getAttribute('data-actual-solver-time')
  await page.waitForTimeout(160)
  assert.equal(await canvas.getAttribute('data-actual-solver-time'), pausedShot)
  await page.locator('#gym-camera-follow').click()
  assert.equal(await canvas.getAttribute('data-camera'), 'follow')
  await page.locator('#gym-pause').click()
  await page.waitForFunction(() => document.querySelector('#gym-canvas')?.dataset.finished === 'true')
  assert.equal(await canvas.getAttribute('data-hand-contact'), 'true')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.ok(Number(await canvas.getAttribute('data-peak-height')) > 3.05)
  assert.equal(await canvas.getAttribute('data-upright'), 'true')
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await page.locator('#gym-points').textContent(), '2')
  await page.locator('#gym-camera-rim').click()
  assert.equal(await canvas.getAttribute('data-camera'), 'rim')
  await page.locator('#gym-replay').click()
  assert.equal(await page.locator('#gym-time-scale').textContent(), '½× slow')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'finished')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await page.locator('#gym-shots').textContent(), '1')
  assert.equal(await page.locator('#gym-points').textContent(), '2')
  await page.locator('#gym-reset').click()
  assert.ok(await page.locator('#gym-replay').isDisabled())
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('#gym-range').selectOption('long')
  await page.waitForURL(origin + '/arena?range=long')
  await page.waitForFunction(() => document.querySelector('#arena-status')?.dataset.state === 'ready')
  assert.equal(await canvas.getAttribute('data-shot-distance'), '2.8')
  assert.equal(await page.locator('#gym-range').inputValue(), 'long')
  await page.locator('#gym-shoot').click()
  await page.waitForFunction(() => document.querySelector('#gym-canvas')?.dataset.finished === 'true')
  assert.equal(await canvas.getAttribute('data-hand-contact'), 'true')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await canvas.getAttribute('data-upright'), 'true')
  assert.ok(await page.locator('#game-link').isVisible())
  await page.locator('#game-link').click()
  await page.waitForURL(origin + '/arena?mode=game')
  await page.setViewportSize({ width: 1100, height: 840 })
  const court = page.locator('#court')
  await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'ready')
  assert.ok(await canvas.isHidden())
  assert.ok(await page.locator('#shot-link').isVisible())
  assert.equal(await court.getAttribute('data-mapped-bodies'), '180')
  assert.equal(await court.getAttribute('data-players'), '6')
  await page.locator('#match-help img').evaluate((img) => img.decode())
  assert.equal(await page.locator('a[href$=".excalidraw"]').count(), 0)
  await page.locator('#local').check()
  await page.locator('#play-call').selectOption('Dunk')
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#court')?.dataset.phase === 'drive')
  await page.locator('#play').click()
  const paused = await court.getAttribute('data-time')
  await page.waitForTimeout(250)
  assert.equal(await court.getAttribute('data-time'), paused)
  await page.locator('#match .gym-camera button').filter({ hasText: 'Follow' }).click()
  await page.locator('#play').click()
  await page.locator('#release').waitFor({ state: 'visible' })
  await page.waitForFunction(
    () =>
      document.querySelector('#court')?.dataset.team === '1' &&
      document.querySelector('#match-state')?.dataset.state === 'ready',
  )
  assert.equal(await page.locator('#blue-score').textContent(), '2')
  await page.locator('#play-call').selectOption('Three-pointer')
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#court')?.dataset.play === 'Three-pointer')
  await page.locator('#new-game').click()
  assert.equal(await page.locator('#blue-score').textContent(), '0')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1100, height: 840 })
  await page.goto(url + 'arena?mode=contact')

  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#arena-status').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
  assert.equal(await canvas.getAttribute('data-controller'), 'contact')
  assert.equal(await canvas.getAttribute('data-players'), '1')
  assert.equal(await canvas.getAttribute('data-mapped-bodies'), '30')
  assert.equal(await canvas.getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('#gym-style').inputValue(), 'set')
  assert.equal(await page.locator('#gym-contact').textContent(), 'Hands · Both')
  assert.deepEqual(
    (await page.locator('.arena-sports a').allTextContents()).map((t) => t.trim()),
    ['Basketball', 'Badminton'],
  )
  await page.waitForFunction(() => document.querySelector('#lab-help img')?.naturalWidth > 0)
  assert.equal(await page.locator('img[src$="/humanoid-arena-shot.svg"]').count(), 1)
  if (process.env.GYM_SCREENSHOT) await page.screenshot({ path: process.env.GYM_SCREENSHOT })
  await page.locator('#gym-camera-grip').click()
  assert.equal(await page.locator('#gym-camera-grip').getAttribute('aria-pressed'), 'true')
  await page.locator('#gym-shoot').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '1')
  assert.equal(await page.locator('#gym-makes').textContent(), '1')
  assert.equal(await page.locator('#gym-points').textContent(), '2')
  console.log('First real basket and recovery')
  assert.equal(await canvas.getAttribute('data-hand-contact'), 'true')
  assert.equal(await canvas.getAttribute('data-upright'), 'true')
  assert.equal(await canvas.getAttribute('data-foot-pads'), '8')
  assert.equal(await page.locator('#gym-rim').textContent(), 'Rim · 0.7 cm')
  assert.equal(await page.locator('#gym-contact').textContent(), 'Hands · Free')
  await page.locator('#gym-command').fill('high arc')
  await page.locator('#gym-command-run').click()
  await page.waitForFunction(() => document.querySelector('#gym-shots').textContent === '2')
  assert.equal(await page.locator('#gym-makes').textContent(), '2')
  assert.equal(await page.locator('#gym-points').textContent(), '4')
  assert.equal(await page.locator('#gym-style').inputValue(), 'arc')
  assert.equal(await page.locator('#gym-rim').textContent(), 'Rim · 0.4 cm')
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
  await page.locator('.arena-sports a[href="/arena/badminton-return"]').click()
  await page.waitForURL(origin + '/arena/badminton-return')
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'ready')
  await page.locator('.arena-sports a[href="/arena"]').click()
  await page.waitForURL(origin + '/arena')
  await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'ready')
  assert.equal(await court.getAttribute('data-controller'), 'trained-3v3')
  assert.equal(await court.getAttribute('data-physics-hz'), '120')
  assert.deepEqual(errors, [])
  console.log(
    'Trained regulation basket, replay, half-court game, contact lab, pause and recovery, mobile layout and offline sport navigation passed.',
  )
} finally {
  await b.close()
  await server.close()
}
