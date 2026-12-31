import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 640, height: 640 },
  reducedMotion: 'reduce',
  chromeExecutable: process.env.CHROME_EXECUTABLE,
  timeout: 120000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window)
    let callbacks = 0
    window.requestAnimationFrame = (fn) =>
      frame((now) => {
        callbacks++
        fn(now)
      })
    // Use the original function for the test's own ticks. A blocked graphics
    // queue must not look like an idle page just because a timer expired.
    window.countCallbacks = async () => {
      const start = callbacks
      for (let i = 0; i < 4; i++) await new Promise(frame)
      return callbacks - start
    }
  })
  async function idle(state) {
    await page.waitForFunction((s) => document.querySelector('#bd-status')?.dataset.state === s, state, {
      polling: 50,
    })
    await page.evaluate(() => window.countCallbacks()) // Let the last pose and resize settle.
    assert.equal(await page.evaluate(() => window.countCallbacks()), 0, state)
  }

  await page.goto(url + 'arena/badminton-return')
  await idle('ready')
  const camera = await page.evaluate(() => {
    document.querySelector('#bd-follow').click()
    return window.countCallbacks()
  })
  assert.ok(camera > 0, 'camera change wakes the idle court')
  await page.evaluate(() => {
    document.querySelector('#bd-slow').click()
    document.querySelector('#bd-start').click()
    document.querySelector('#bd-pause').click()
  })
  await idle('paused')
  const redraws = await page.evaluate(() => {
    const trail = document.querySelector('#bd-trail')
    trail.click()
    trail.click()
    return window.countCallbacks()
  })
  assert.equal(redraws, 1, 'coalesce paused changes into one draw')
  const time = await page.locator('#bd-canvas').getAttribute('data-presented-time')
  await page.locator('#bd-pause').evaluate((button) => button.click())
  await page.waitForFunction(
    (t) => Number(document.querySelector('#bd-canvas').dataset.presentedTime) > t,
    Number(time),
    { polling: 50 },
  )
  await page.locator('#bd-reset').evaluate((button) => button.click())
  await idle('ready')
  assert.deepEqual(errors, [])
})
