// Real built Go2 embodiment page with compressed licensed meshes, MuJoCo WASM
// physics, and visible user controls. No network is allowed outside localhost.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const url = server.resolvedUrls.local[0]
const origin = new URL(url).origin
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1320, height: 900 },
    reducedMotion: 'reduce',
  })
  await context.route('**/*', (r) => {
    const target = new URL(r.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return r.continue()
    errors.push('Unexpected network: ' + target.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(90000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  const state = (expected) =>
    page.waitForFunction((s) => document.querySelector('#model-state').dataset.state === s, expected)
  const number = async (selector) => parseFloat(await page.locator(selector).textContent())
  const sample = async () => ({
    height: await number('#go2-height'),
    tiltDegrees: await number('#go2-tilt'),
    feet: await number('#go2-feet'),
    simTime: await number('#go2-time'),
  })
  await page.goto(new URL('embodiments.html', url).href)
  await page.waitForFunction(() => document.querySelector('#model-state').dataset.state !== 'loading')
  assert.equal(
    await page.locator('#model-state').getAttribute('data-state'),
    'ready',
    await page.locator('#go2-error').textContent(),
  )
  assert.equal(await page.locator('#go2-canvas').getAttribute('data-mapped-bodies'), '13')
  assert.equal(await page.locator('#go2-joints tr').count(), 12)
  const initial = await sample()
  assert.equal(initial.feet, 4)
  assert.ok(initial.height > 0.25 && initial.height < 0.27)
  // A screenshot of the actual visible renderer, not a synthetic illustration.
  if (process.env.GO2_SCREENSHOT) {
    const png = await page.screenshot({ path: process.env.GO2_SCREENSHOT })
    assert.ok(png.byteLength > 25000)
  }
  console.log('Rendered all 13 model bodies; auditing accessibility')
  assert.deepEqual(
    (await new AxeBuilder({ page }).analyze()).violations.map((v) => [
      v.id,
      v.nodes.map((n) => n.target),
    ]),
    [],
  )
  console.log('Accessibility passed; crouch and pause')
  await page.locator('#go2-crouch').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#go2-time').textContent) > 0.2)
  await page.locator('#go2-pause').click()
  await state('paused')
  const at = await number('#go2-time')
  await new Promise((r) => setTimeout(r, 350))
  assert.equal(await number('#go2-time'), at)
  await page.locator('#go2-pause').click()
  await state('done')
  const crouched = await sample()
  console.log('Crouch:', JSON.stringify(crouched))
  assert.equal(crouched.feet, 4)
  assert.ok(crouched.height < initial.height - 0.06 && crouched.height > 0.14)
  assert.ok(crouched.tiltDegrees < 6)
  assert.equal(crouched.simTime, 2)
  await page.locator('#go2-stand').click()
  await state('running')
  await state('done')
  const standing = await sample()
  console.log('Stand:', JSON.stringify(standing))
  assert.equal(standing.feet, 4)
  assert.ok(Math.abs(standing.height - initial.height) < 0.015)
  assert.equal(standing.simTime, 4)
  await page.locator('#go2-reset').click()
  await state('ready')
  assert.equal(await number('#go2-time'), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      mappedBodies: 13,
      jointRows: 12,
      initial,
      crouched,
      standing,
      mobileNoOverflow: true,
      networkErrors: 0,
    }),
  )
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
