import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible, assertMobile, waitForLearnedState } from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 960, height: 760 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 300000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const state = (expected) => waitForLearnedState(page, expected)
  const time = async () => parseFloat(await page.locator('#learned-time').textContent())
  const reach = (t) =>
    page.waitForFunction((t) => parseFloat(document.querySelector('#learned-time').textContent) >= t, t)
  await page.goto(url + 'g1-locomotion')
  await state('ready')
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-mapped-bodies'), '30')
  await assertAccessible(page)
  if (process.env.LEARNED_READY)
    await page.locator('.learned-stage').screenshot({ path: process.env.LEARNED_READY })
  await page.locator('[data-velocity=stand]').click()
  const start = Date.now()
  await page.locator('#learned-start').click()
  await state('running')
  await reach(1.2)
  await page.locator('#learned-pause').click()
  await state('paused')
  const pausedAt = Date.now(),
    pause = await time()
  await page.waitForTimeout(350)
  assert.equal(await time(), pause)
  await page.locator('#learned-pause').click()
  await state('running')
  const pauseWall = Date.now() - pausedAt
  const steps = []
  for (const [id, t] of [
    ['forward', 2],
    ['fast', 5],
    ['strafe', 8],
    ['turn', 11],
    ['reverse', 14],
  ]) {
    await reach(t)
    const before = await time()
    await page.locator('[data-velocity=' + id + ']').click()
    assert.equal(await page.locator('[data-velocity=' + id + ']').getAttribute('aria-pressed'), 'true')
    const after = await time()
    assert.ok(after >= before)
    steps.push({ id, before, after })
    console.log('live command', id, before, after)
    if (id === 'fast' && process.env.LEARNED_WALK)
      await page.locator('.learned-stage').screenshot({ path: process.env.LEARNED_WALK })
  }
  await state('done')
  await page.waitForFunction(() => document.querySelector('#learned-time')?.textContent === '21.00 s')
  assert.equal(await time(), 21)
  assert.equal(await page.locator('#learned-command').textContent(), 'Stand')
  assert.ok(parseFloat(await page.locator('#learned-distance').textContent()) > 1)
  assert.match(await page.locator('#learned-contacts').textContent(), /swings/)
  const wall = (Date.now() - start - pauseWall) / 1000
  assert.ok(wall >= 20.7)
  if (process.env.LEARNED_END)
    await page.locator('.learned-stage').screenshot({ path: process.env.LEARNED_END })
  await page.locator('#learned-reset').click()
  await state('ready')
  assert.equal(await time(), 0)
  await assertMobile(page, page.locator('#learned-start'))
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      visualTriangles: 393270,
      mappedBodies: 30,
      commands: steps,
      finalSimTime: 21,
      wallPlaybackSeconds: wall,
      pause,
      reset: true,
      accessibilityViolations: 0,
      mobileWidths: [390, 320],
      errors,
    }),
  )
})
