import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible, assertMobile } from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 1100, height: 800 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 240000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const state = (s) =>
    page.waitForFunction((s) => document.querySelector('#arena-status')?.dataset.state === s, s)
  await page.goto(url + 'arena/carry')
  await state('ready')
  assert.equal(await page.locator('#carry-hands').textContent(), 'Hands · 2/2')
  assert.equal(await page.locator('#carry-pads').textContent(), 'Sole pads · 8/8')
  assert.equal(await page.locator('#carry-time').textContent(), '0.00 s')
  assert.equal(await page.locator('#gym-canvas').getAttribute('data-visual-triangles'), '393270')
  await assertAccessible(page)
  if (process.env.CARRY_READY) await page.screenshot({ path: process.env.CARRY_READY })
  const started = Date.now()
  await page.locator('#carry-start').click()
  await state('running')
  await page.waitForFunction(() => document.querySelector('#gym-canvas')?.dataset.stage === 'swing-lift')
  if (process.env.CARRY_SWING) await page.screenshot({ path: process.env.CARRY_SWING })
  await page.locator('#carry-pause').click()
  await state('paused')
  const pausedTime = await page.locator('#carry-time').textContent()
  const pauseAt = Date.now()
  await page.waitForTimeout(450)
  assert.equal(await page.locator('#carry-time').textContent(), pausedTime)
  await page.locator('#carry-pause').click()
  await state('running')
  const pausedDuration = Date.now() - pauseAt
  await state('done')
  assert.equal(await page.locator('#carry-time').textContent(), '12.60 s')
  assert.equal(await page.locator('#carry-ball').textContent(), '3.7 cm')
  assert.equal(await page.locator('#carry-foot').textContent(), '5.2 cm')
  assert.equal(await page.locator('#carry-hands').textContent(), 'Hands · 2/2')
  assert.equal(await page.locator('#carry-pads').textContent(), 'Sole pads · 8/8')
  assert.equal(await page.locator('#carry-grip').textContent(), 'Dual contact · 100.0%')
  assert.equal(await page.locator('#carry-lift').textContent(), 'Lift · 2.4 cm')
  assert.ok(await page.locator('#carry-start').isDisabled())
  const wall = (Date.now() - started - pausedDuration) / 1000
  assert.ok(wall >= 12.3, 'cannot accelerate faster than 1x wall time')
  if (process.env.CARRY_END) await page.screenshot({ path: process.env.CARRY_END })
  await page.locator('#carry-reset').click()
  await state('ready')
  assert.ok(await page.locator('#carry-start').isEnabled())
  assert.equal(await page.locator('#carry-time').textContent(), '0.00 s')
  await assertMobile(page, page.locator('#carry-start'))
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      visualTriangles: 393270,
      simulationSeconds: 12.6,
      wallPlaybackSeconds: wall,
      pausedTime,
      ballAdvanceCm: 3.7,
      footAdvanceCm: 5.2,
      dualContact: 100,
      pads: 8,
      mobileWidths: [390, 320],
      axe: 0,
      errors,
    }),
  )
})
