// Smoke-test the Pages export's real same-origin UI in a secure loopback
// context with the same COOP/COEP headers as the static deployment.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

process.env.ROBOT_ISOLATED_HEADERS = '1'
const server = await preview()
const origin = new URL(server.resolvedUrls.local[0]).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    ...(process.env.CLOUDFLARE_MOBILE_SMOKE === '1' ? ['--disable-webgpu'] : []),
  ],
})
const mobile = process.env.CLOUDFLARE_MOBILE_SMOKE === '1'
const paths = [
  '/arena',
  '/arena/badminton-return',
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
  for (const path of mobile ? ['/arena/badminton-return'] : ['/', ...paths, '/about']) {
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
    await page.goto(origin + path)
    assert.equal(await page.evaluate(() => crossOriginIsolated), true, path)
    if (mobile) {
      const adapter = await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()))
      assert.equal(adapter, false, 'The mobile test must use WASM without a WebGPU adapter')
    }
    if (path === '/') {
      await page.waitForSelector('#status[data-state="ready"]')
    } else if (path === '/about') {
      const media = await page.locator('video').evaluate(async (video) => {
        video.muted = true
        await video.play()
        await new Promise((resolve, reject) => {
          const started = performance.now()
          const timer = setInterval(() => {
            if (video.currentTime > 0.15 || performance.now() - started > 15000) {
              clearInterval(timer)
              if (video.currentTime > 0.15) resolve()
              else reject(new Error('Tour never advanced'))
            }
          }, 50)
        })
        const actual = {
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
          time: video.currentTime,
        }
        video.pause()
        return actual
      })
      assert.equal(media.width, 1920)
      assert.equal(media.height, 1080)
      assert.ok(Math.abs(media.duration - 46) < 0.1)
      assert.ok(media.time > 0.15)
    } else {
      const badminton = path.endsWith('badminton-return')
      await page.waitForSelector((badminton ? '#bd-status' : '#match-state') + '[data-state="ready"]')
      await page.locator(badminton ? '#bd-start' : '#play').click()
      if (badminton) {
        await page.waitForFunction(() => parseFloat(document.getElementById('bd-time').textContent) > 0.3)
      } else {
        await page.waitForFunction(() => Number(document.getElementById('court').dataset.time) > 0.5)
      }
      await page.locator(badminton ? '#bd-pause' : '#play').click()
    }
    await page.close()
    console.log('Hosted export passed:', path)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
