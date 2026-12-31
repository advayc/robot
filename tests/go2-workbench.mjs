// Real static Next export of the primary workbench Go2 selection.
// Includes both full-resolution official visual geometry and bounded physics,
// not a screenshot-only or stubbed language-policy test.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview()
const url = server.resolvedUrls.local[0]
const origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1320, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await context.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return route.continue()
    errors.push('Unexpected request ' + target.href)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(90000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  const state = (id, value) =>
    page.waitForFunction(
      ([id, value]) => document.querySelector(id)?.dataset.state === value,
      [id, value],
    )
  const metric = async (id) => parseFloat(await page.locator(id).textContent())
  const sample = async () => ({
    height: await metric('#go2-height'),
    tilt: await metric('#go2-tilt'),
    feet: await metric('#go2-feet'),
    time: await metric('#go2-time'),
  })
  const chooseGo2 = async () => {
    if (!(await page.locator('#select-go2').isVisible())) {
      await page.locator('#nav-research').click()
      await page.waitForURL(origin + '/research')
      await page.locator('a[href="/?robot=go2"]').click()
    } else await page.locator('#select-go2').click()
    await state('#model-state', 'ready')
    assert.equal(await page.locator('#select-go2').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#go2-canvas').getAttribute('data-mapped-bodies'), '13')
    assert.equal(await page.locator('#go2-canvas').getAttribute('data-visual-triangles'), '398432')
    assert.equal(await page.locator('#go2-joints tr').count(), 12)
    assert.ok(await page.locator('#go2-rail').isVisible())
    assert.ok(!(await page.locator('#viewer').isVisible()))
    assert.ok(!(await page.locator('#rail').isVisible()))
    assert.ok(await page.locator('#train').isDisabled())
    assert.match(
      await page.locator('#go2-rail').innerText(),
      /language (and learned\s+locomotion are not enabled|commands and learned locomotion are not available)/i,
    )
    assert.equal(new URL(page.url()).searchParams.get('robot'), 'go2')
  }
  await page.goto(url)
  await state('#status', 'ready')
  assert.equal(await page.locator('#go2-stage, #go2-rail, #g1-stage, #g1-rail').count(), 0)
  await chooseGo2()
  assert.equal(await page.locator('#g1-stage, #g1-rail').count(), 0)
  const initial = await sample()
  assert.ok(initial.height > 0.25 && initial.height < 0.27)
  assert.equal(initial.feet, 4)
  if (process.env.GO2_SCREENSHOT) {
    const png = await page.screenshot({ path: process.env.GO2_SCREENSHOT })
    assert.ok(png.byteLength > 35000)
  }
  const violations = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  await page.locator('#go2-grid').click()
  assert.equal(await page.locator('#go2-grid').getAttribute('aria-pressed'), 'false')
  await page.locator('#go2-grid').click()
  await page.locator('#go2-camera').click()
  await page.locator('#theme').click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  if (process.env.GO2_DARK_SCREENSHOT) await page.screenshot({ path: process.env.GO2_DARK_SCREENSHOT })
  await page.locator('#theme').click()
  await page.locator('#go2-crouch').click()
  await state('#model-state', 'running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#go2-time').textContent) > 0.2)
  await page.locator('#go2-pause').click()
  await state('#model-state', 'paused')
  const pausedAt = await metric('#go2-time')
  await page.waitForTimeout(250)
  assert.equal(await metric('#go2-time'), pausedAt)
  await page.locator('#go2-pause').click()
  await state('#model-state', 'done')
  const crouch = await sample()
  assert.equal(crouch.time, 2)
  assert.equal(crouch.feet, 4)
  assert.ok(crouch.height < initial.height - 0.06 && crouch.height > 0.14)
  await page.locator('#go2-stand').click()
  await state('#model-state', 'done')
  const stand = await sample()
  assert.equal(stand.time, 4)
  assert.equal(stand.feet, 4)
  assert.ok(Math.abs(stand.height - initial.height) < 0.015)
  await page.locator('#go2-crouch').click()
  await state('#model-state', 'running')
  await page.locator('[data-robot=quad]').click()
  await state('#status', 'ready')
  assert.equal(await page.locator('[data-robot=quad]').getAttribute('aria-pressed'), 'true')
  assert.ok(await page.locator('#viewer').isVisible())
  assert.ok(await page.locator('#prompt').isVisible())
  assert.ok(!(await page.locator('#go2-stage').isVisible()))
  assert.ok(await page.locator('#train').isEnabled())
  assert.equal(new URL(page.url()).searchParams.get('robot'), 'quad')
  await page.locator('#prompt').fill('stand')
  await page.locator('#run').click()
  await state('#status', 'done')
  await chooseGo2()
  assert.equal((await sample()).time, 0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.ok(await page.locator('#go2-canvas').isVisible())
    assert.ok(await page.locator('#go2-crouch').isEnabled())
    if (width === 390 && process.env.GO2_MOBILE_SCREENSHOT)
      await page.screenshot({ path: process.env.GO2_MOBILE_SCREENSHOT, fullPage: true })
  }
  // A dropped lazy import must leave the language robot usable. Retry via a
  // fresh navigation because the browser can cache a failed module request.
  await page.route('**/runtime/chunks/workbench-*.js', (route) => route.abort(), { times: 1 })
  await page.goto(url + '?robot=go2')
  const retry = page.locator('#problem a')
  await retry.waitFor()
  assert.ok(await page.locator('#viewer').isVisible())
  assert.ok(await page.locator('#train').isEnabled())
  assert.ok(await page.locator('[data-robot=quad]').isEnabled())
  await page.route('**/embodiments/go2.glb', (route) => route.abort(), { times: 1 })
  await retry.click()
  await state('#model-state', 'error')
  assert.ok(await page.locator('#go2-error').isVisible())
  assert.ok(await page.locator('#go2-stand').isDisabled())
  await page.locator('#select-go2').click()
  await state('#model-state', 'ready')
  assert.equal(await page.locator('#go2-stage').count(), 1)
  assert.ok(await page.locator('#go2-error').isHidden())
  assert.equal(await page.locator('#select-go2').getAttribute('aria-pressed'), 'true')
  assert.ok(await page.locator('#go2-stage').isVisible())
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        completeOfficialTriangles: 398432,
        renderedBodies: 13,
        actuators: 12,
        initial,
        crouch,
        stand,
        pausedAt,
        switchedMidPoseAndRanLanguage: true,
        returnedFreshGo2: true,
        mobileWidths: [390, 320],
        directEntry: true,
        accessibilityViolations: 0,
        errors,
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
  await server.close()
}
