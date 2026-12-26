import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return r.continue()
    errors.push(u.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(180000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const state = (s) =>
    page.waitForFunction((s) => document.querySelector('#g1-state')?.dataset.state === s, s)
  await page.goto(url + '?robot=g1')
  await state('ready')
  assert.ok(await page.locator('#g1-step').isEnabled())
  assert.match(await page.locator('#g1-step').textContent(), /scripted/i)
  assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
  assert.equal(await page.locator('#g1-canvas').getAttribute('data-visual-triangles'), '393270')
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  if (process.env.G1_STEP_READY) await page.screenshot({ path: process.env.G1_STEP_READY })
  await page.locator('#g1-step').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#g1-time').textContent) > 0.2)
  await page.locator('#g1-pause').click()
  await state('paused')
  const pause = await page.locator('#g1-time').textContent()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#g1-time').textContent(), pause)
  await page.locator('#g1-pause').click()
  await state('running')
  await page.waitForFunction(() =>
    /swing-lift|swing lift/.test(document.querySelector('#g1-step-info').textContent),
  )
  if (process.env.G1_STEP_SWING) await page.screenshot({ path: process.env.G1_STEP_SWING })
  await state('done')
  assert.equal(await page.locator('#g1-time').textContent(), '8.79 s')
  assert.match(await page.locator('#g1-step-info').textContent(), /foot 7.1 cm/)
  assert.match(await page.locator('#g1-step-info').textContent(), /clearance 2.1 cm/)
  assert.match(await page.locator('#g1-step-info').textContent(), /pelvis 3.0 cm/)
  assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
  for (const id of ['#g1-step', '#g1-stand', '#g1-crouch', '#g1-step-side'])
    assert.ok(await page.locator(id).isDisabled())
  if (process.env.G1_STEP_END) await page.screenshot({ path: process.env.G1_STEP_END })
  await page.locator('#g1-reset').click()
  await state('ready')
  assert.ok(await page.locator('#g1-step').isEnabled())
  await page.locator('#g1-step-side').selectOption('left')
  await page.locator('#g1-step').click()
  await state('running')
  await page.locator('#g1-reset').click()
  await state('ready')
  assert.equal(await page.locator('#g1-time').textContent(), '0.00 s')
  assert.ok(await page.locator('#g1-step').isEnabled())
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.ok(await page.locator('#g1-step').isVisible())
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      rightScriptedStep: true,
      actualPoseTime: '8.79 s',
      recoveredPads: 8,
      pause,
      resetRequired: true,
      secondLeftAttemptReset: true,
      accessibilityViolations: 0,
      mobileWidths: [390, 320],
      errors,
    }),
  )
} finally {
  await browser.close()
  await server.close()
}
