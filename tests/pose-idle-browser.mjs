import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'

const options = { viewport: { width: 1240, height: 800 }, reducedMotion: 'reduce', timeout: 90000 }
await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window)
    const gl = WebGL2RenderingContext.prototype
    const draw = gl.drawElements
    let callbacks = 0
    window.draws = 0
    gl.drawElements = function (...args) {
      if (this.canvas.id === 'go2-canvas' || this.canvas.id === 'g1-canvas') window.draws++
      return draw.apply(this, args)
    }
    window.requestAnimationFrame = (fn) =>
      frame((now) => {
        callbacks++
        fn(now)
      })
    // Allow the camera to settle, then require four quiet display ticks.
    // Use the original frame function so the probe doesn't count itself.
    window.isIdle = async () => {
      let quiet = 0
      for (let i = 0; i < 160; i++) {
        const before = callbacks + window.draws
        await new Promise(frame)
        quiet = callbacks + window.draws === before ? quiet + 1 : 0
        if (quiet === 4) return true
      }
      return false
    }
  })
  for (const robot of ['go2', 'g1']) {
    const id = (name) => '#' + robot + '-' + name
    const status = robot === 'go2' ? '#model-state' : '#g1-state'
    const draws = () => page.evaluate(() => window.draws)
    async function idle(state) {
      await page.locator(status + '[data-state="' + state + '"]').waitFor()
      assert.ok(await page.evaluate(() => window.isIdle()), robot + ' still rendering while ' + state)
    }
    await page.goto(url + '?robot=' + robot)
    await idle('ready')
    assert.ok((await draws()) > 0)
    const box = await page.locator(id('canvas')).boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    // Repeated distance clamping can emit change events on a stationary camera.
    await page.mouse.move(x, y)
    const initial = await draws()
    await page.mouse.wheel(0, -8500)
    await page.waitForFunction((n) => window.draws > n, initial, { polling: 25 })
    await idle('ready')
    await page.click(id('camera'))
    await idle('ready')
    async function tilt(dy) {
      const before = await draws()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + dy)
      await page.mouse.up()
      await idle('ready')
      assert.ok((await draws()) > before, robot + ' stuck at tilt limit')
    }
    await tilt(-230)
    await tilt(35)
    await page.click(id('crouch'))
    await page.waitForFunction((s) => parseFloat(document.querySelector(s).textContent) > 0.2, id('time'))
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const before = await draws()
    await page.locator(id('grid')).evaluate((button) => button.click())
    await idle('paused')
    assert.equal(await draws(), before)
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await idle('paused')
    assert.ok((await draws()) > before, robot + ' lost a hidden grid change')
    await page.click(id('pause'))
    await idle('done')
    assert.equal(await page.textContent(id('time')), robot === 'go2' ? '2.00 s' : '3.00 s')
  }
  assert.deepEqual(errors, [])
})
