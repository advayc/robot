// Run against the static export. --profile also works on an older build with a continuous loop.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const profile = process.argv.includes('--profile')
const server = await preview()
const browser = await chromium.launch({
  channel:
    process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined),
  executablePath: process.env.CHROME_EXECUTABLE || undefined,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1240, height: 800 },
    reducedMotion: 'no-preference',
  })
  const cdp = await page.context().newCDPSession(page)
  const errors = []
  page.setDefaultTimeout(90000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const calls = (window.calls = { frames: 0, draws: 0, reads: 0, maps: 0 })
    const pending = (window.pendingFrames = new Set())
    const request = window.requestAnimationFrame
    const cancel = window.cancelAnimationFrame
    window.requestAnimationFrame = (fn) => {
      const id = request((time) => {
        pending.delete(id)
        calls.frames++
        fn(time)
      })
      pending.add(id)
      return id
    }
    window.cancelAnimationFrame = (id) => {
      pending.delete(id)
      cancel(id)
    }
    const count = (proto, method, id, counter) => {
      const original = proto[method]
      proto[method] = function (...args) {
        if (this.canvas.id === id) calls[counter]++
        return original.apply(this, args)
      }
    }
    const gl = WebGL2RenderingContext.prototype
    for (const method of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
      count(gl, method, 'scene', 'draws')
    count(gl, 'readPixels', 'scene', 'reads')
    count(CanvasRenderingContext2D.prototype, 'drawImage', 'sensor', 'maps')
  })
  // Timer polling keeps the test itself out of the animation callback counts.
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { polling: 25 })
  const settled = () => wait(() => !window.pendingFrames.size)
  const state = (status) => wait((s) => document.querySelector('#status')?.dataset.state === s, status)
  const click = (selector) => page.evaluate((s) => document.querySelector(s).click(), selector)
  const time = () => page.evaluate(() => parseFloat(document.querySelector('#time').textContent))
  const measure = async (rate, robot, mode) => {
    const active = mode === 'active'
    if (!active) {
      if (profile) await page.waitForTimeout(250)
      else await settled()
    }
    const ms = profile ? (active || mode === 'hidden' ? 1200 : 2000) : 400
    const before = await time()
    const result = await page.evaluate(async (duration) => {
      const start = performance.now()
      const previous = { ...window.calls }
      await new Promise((resolve) => setTimeout(resolve, duration))
      const counts = {}
      for (const key in previous) counts[key] = window.calls[key] - previous[key]
      return { ms: Math.round(performance.now() - start), ...counts }
    }, ms)
    const elapsed = (await time()) - before
    console.log(JSON.stringify({ rate, robot, mode, ...result }))
    if (active) {
      assert.ok(result.frames && result.draws && elapsed > 0, robot + ' stopped advancing')
    } else {
      assert.equal(elapsed, 0, robot + ' clock advanced during ' + mode)
      if (!profile)
        for (const key of ['frames', 'draws', 'reads', 'maps'])
          assert.equal(result[key], 0, robot + ' ' + mode + ' still issued ' + key)
    }
  }
  await page.goto(server.resolvedUrls.local[0])
  await state('ready')
  for (const rate of profile ? [1, 4] : [1]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    for (const robot of ['biped', 'quad', 'spot', 'arms']) {
      await click('[data-robot="' + robot + '"]')
      await state('ready')
      await measure(rate, robot, 'idle')
      await click('#run')
      await wait(() => parseFloat(document.querySelector('#time').textContent) > 0.1)
      await measure(rate, robot, 'active')
      await click('#pause')
      await state('paused')
      await measure(rate, robot, 'paused')
      if (!profile) {
        const pending = await page.evaluate(() => {
          for (let i = 0; i < 30; i++) document.querySelector('#pause').click()
          return window.pendingFrames.size
        })
        assert.equal(pending, 1, 'rapid pause and resume must share a single frame')
        await settled()
      }
      await click('#pause')
      const pausedAt = await time()
      await wait((t) => parseFloat(document.querySelector('#time').textContent) > t, pausedAt)
      // Force the visibility path even on headless browsers that keep dispatching rAF.
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await state('paused')
      await click('#grid')
      await measure(rate, robot, 'hidden')
      const draws = await page.evaluate(() => {
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
        return window.calls.draws
      })
      await state('paused')
      if (!profile) await wait((n) => window.calls.draws > n, draws)
      await click('#stop')
      await state('stopped')
    }
  }

  if (!profile) {
    await click('[data-robot=biped]')
    await state('ready')
    await click('[data-panel=inspect]')
    await settled()
    const readings = await page.locator('#joints .reading').allTextContents()
    assert.ok(
      readings.length && readings.every(Boolean),
      'opening the inspector must refresh idle joints',
    )
    await click('#inspect .back')
    // Read the canvas in the same frame as the preset redraw, before WebGL
    // discards its drawing buffer. Compare within this browser and GPU only.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const orbitPixels = () =>
      page.evaluate(async () => {
        document.querySelector('[data-view=orbit]').click()
        await new Promise(requestAnimationFrame)
        return document.querySelector('#scene').toDataURL()
      })
    const orbit = await orbitPixels()
    // Overshoot the pitch limit. After settling, a small reverse drag must
    // rotate immediately instead of fighting inertia left over from the first drag.
    const scene = await page.locator('#scene').boundingBox()
    const tilt = async (distance) => {
      const x = scene.x + scene.width / 2
      const y = scene.y + scene.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + distance)
      await page.mouse.up()
    }
    await tilt(-235)
    await settled()
    const clamped = await page.evaluate(() => window.calls.draws)
    await tilt(40)
    await settled()
    assert.ok((await page.evaluate(() => window.calls.draws)) > clamped, 'orbit stuck at pitch limit')
    assert.ok((await orbitPixels()) === orbit, 'residual camera motion shifted the orbit preset')
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    const before = await page.evaluate(() => window.calls.frames)
    await click('[data-view=top]')
    await wait((n) => window.calls.frames >= n + 2, before)
    await measure(1, 'biped', 'overhead')
    const image = await page.locator('#raw').evaluate((canvas) => canvas.toDataURL())
    const box = await page.locator('#sensor').boundingBox()
    const point = (x, y) => [box.x + (box.width * (1 + x)) / 2, box.y + (box.height * (1 - y)) / 2]
    await page.mouse.move(...point(0.278, 0.183))
    await page.mouse.down()
    await page.mouse.move(...point(0.68, -0.11), { steps: 5 })
    await page.mouse.up()
    await wait((old) => document.querySelector('#raw').toDataURL() !== old, image)
    assert.equal(await page.locator('[data-view=top]').getAttribute('aria-pressed'), 'true')
    await measure(1, 'biped', 'after drag')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close().finally(server.close)
}
