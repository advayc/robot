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
    const draw = WebGL2RenderingContext.prototype.drawElements
    window.draws = 0
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      if (this.canvas.id === 'bd-canvas') window.draws++
      return draw.apply(this, args)
    }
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
  // Drag beyond the orbit limit, then reverse just a little. Inertia left
  // over from the first drag used to swallow the entire second gesture.
  await page.setViewportSize({ width: 1240, height: 800 })
  const box = await page.locator('#bd-canvas').boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  async function drag(dy) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + dy)
    await page.mouse.up()
    const settled = await page.evaluate(async () => {
      for (let i = 0; i < 40; i++) if ((await window.countCallbacks()) === 0) return true
      return false
    })
    assert.ok(settled, 'camera should go back to sleep')
  }
  await drag(-230)
  const before = await page.evaluate(() => window.draws)
  await drag(35)
  assert.ok((await page.evaluate(() => window.draws)) > before, 'reverse drag must move the camera')
  await idle('ready')
  assert.deepEqual(errors, [])
})
