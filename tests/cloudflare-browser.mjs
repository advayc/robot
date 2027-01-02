// Verify the same rules on the export, in Wrangler and on a Pages preview.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { preview } from '../scripts/preview.mjs'
import { noWebGPU, webglArgs } from './offline-page.mjs'

process.env.ROBOT_ISOLATED_HEADERS = '1'
const mobile = process.env.CLOUDFLARE_MOBILE_SMOKE === '1'
const target = process.env.CLOUDFLARE_TEST_ORIGIN
const server = target ? null : await preview()
const origin = new URL(target || server.resolvedUrls.local[0]).origin
const browser = process.argv.includes('--webkit')
  ? await webkit.launch()
  : await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      headless: true,
      args: [...webglArgs, ...(mobile ? noWebGPU : [])],
    })
const court = '/arena/badminton-return'
const paths = [
  '/arena',
  court,
  '/arena/table-tennis',
  '/arena/volleyball',
  '/arena/dodgeball',
  '/arena/penalties',
  '/arena/baseball',
]
const errors = []
try {
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1250, height: 820 },
    ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('Cross-origin request: ' + url.href)
    return route.abort()
  })
  for (const path of mobile ? [court, court + '?drill=forehand'] : ['/', ...paths, '/about']) {
    const page = await context.newPage()
    page.setDefaultTimeout(90000)
    page.on('pageerror', (error) => errors.push(path + ': ' + error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + response.url())
    })
    page.on('requestfailed', (request) => {
      // A replaced route or closed tab may abort its own pending fetch.
      if (!request.failure()?.errorText.includes('ABORTED'))
        errors.push(request.url() + ' ' + request.failure()?.errorText)
    })
    // Exercise the sport picker as well as the bookmarked single-player drill.
    if (mobile && path === court) {
      await page.goto(origin + '/arena')
      await page.selectOption('#sport', court)
      await page.waitForURL(origin + court)
    } else await page.goto(origin + path)
    assert.equal(await page.evaluate(() => crossOriginIsolated), true, path)
    if (mobile) {
      const adapter = await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()))
      assert.equal(adapter, false, 'The mobile test must use WASM without a WebGPU adapter')
    }
    if (path === '/') {
      await page.waitForSelector('#status[data-state="ready"]')
    } else if (path === '/about') {
      const video = page.locator('video')
      await video.scrollIntoViewIfNeeded()
      await video.evaluate((v) => {
        v.muted = true
        // Replacing a rejected stream aborts only the first play request.
        void v.play().catch((error) => {
          if (error.name !== 'AbortError') throw error
        })
      })
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0.15)
      const enableSeeking = page.getByRole('button', { name: 'Load full video to enable seeking' })
      if (await enableSeeking.isVisible()) await enableSeeking.click()
      await page.waitForFunction(() => {
        const { seekable } = document.querySelector('video')
        return seekable.length && seekable.end(0) >= 16
      })
      const media = await video.evaluate((v) => {
        v.currentTime = 16
        return { width: v.videoWidth, height: v.videoHeight, duration: v.duration }
      })
      await page.waitForFunction(() => document.querySelector('video').currentTime > 16.1)
      assert.equal(media.width, 1920)
      assert.equal(media.height, 1080)
      assert.ok(Math.abs(media.duration - 46) < 0.1)
    } else {
      const badminton = path.startsWith(court)
      const forehand = path.includes('drill=forehand')
      const status = badminton ? '#bd-status' : '#match-state'
      await page.waitForSelector(status + '[data-state="ready"]')
      if (badminton) {
        await page.waitForSelector('#bd-canvas[data-players="' + (forehand ? '1' : '2') + '"]')
        assert.equal(await page.inputValue('#bd-mode'), forehand ? 'active' : 'game')
      }
      if (mobile && path === court) {
        await page.fill('#prompt', 'Play a game to five')
        await page.click('#run')
        assert.equal(await page.inputValue('#bd-mode'), 'quick')
      } else await page.locator(badminton ? '#bd-start' : '#play').click()
      if (forehand) {
        await page.waitForSelector('#bd-status[data-state="finished"]')
        assert.equal(await page.getAttribute('#bd-canvas', 'data-scored'), 'true')
        assert.equal(await page.getAttribute('#bd-canvas', 'data-recovered'), 'true')
        assert.equal(await page.textContent('#bd-time'), '3.00 s')
      } else {
        if (badminton) {
          await page.waitForFunction(
            () => parseFloat(document.getElementById('bd-time').textContent) > 0.3,
          )
        } else {
          await page.waitForFunction(() => Number(document.getElementById('court').dataset.time) > 0.5)
        }
        await page.locator(badminton ? '#bd-pause' : '#play').click()
        await page.waitForSelector(status + '[data-state="paused"]')
      }
    }
    await page.close()
    console.log('Hosted export passed:', path)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server?.close()
}
