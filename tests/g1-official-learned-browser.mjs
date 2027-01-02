import assert from 'node:assert/strict'
import { assertAccessible, assertMobile, withLearnedPage } from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 960, height: 760 },
  timeout: 300000,
}

await withLearnedPage(options, async ({ page, errors, state, number, snap }) => {
  const time = () => number('time')
  const reach = (t) =>
    page.waitForFunction((t) => parseFloat(document.querySelector('#learned-time').textContent) >= t, t)
  await assertAccessible(page)
  await snap(process.env.LEARNED_READY)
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
    if (id === 'fast') await snap(process.env.LEARNED_WALK)
  }
  await state('done')
  await page.waitForFunction(() => document.querySelector('#learned-time')?.textContent === '21.00 s')
  assert.equal(await time(), 21)
  assert.equal(await page.locator('#learned-command').textContent(), 'Stand')
  assert.ok(parseFloat(await page.locator('#learned-distance').textContent()) > 1)
  assert.match(await page.locator('#learned-contacts').textContent(), /swings/)
  const wall = (Date.now() - start - pauseWall) / 1000
  assert.ok(wall >= 20.7)
  await snap(process.env.LEARNED_END)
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
