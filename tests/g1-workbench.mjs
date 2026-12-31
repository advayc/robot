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
  await context.route('**/*', (r) => {
    const target = new URL(r.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return r.continue()
    errors.push(target.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(150000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const state = (id, value) =>
    page.waitForFunction(
      ([id, value]) => document.querySelector(id)?.dataset.state === value,
      [id, value],
    )
  const metric = async (id) => parseFloat(await page.locator(id).textContent())
  const sample = async () => ({
    height: await metric('#g1-height'),
    tilt: await metric('#g1-tilt'),
    feet: await metric('#g1-feet'),
    pads: await metric('#g1-pads'),
    time: await metric('#g1-time'),
  })
  const choose = async () => {
    if (!(await page.locator('#select-g1').isVisible())) {
      await page.locator('#nav-research').click()
      await page.waitForURL(origin + '/research')
      await page.locator('a[href="/?robot=g1"]').click()
    } else await page.locator('#select-g1').click()
    await state('#g1-state', 'ready')
    assert.equal(await page.locator('#select-g1').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#g1-canvas').getAttribute('data-mapped-bodies'), '30')
    assert.equal(await page.locator('#g1-canvas').getAttribute('data-visual-triangles'), '393270')
    assert.equal(await page.locator('#g1-joints tr').count(), 29)
    assert.ok(await page.locator('#g1-rail').isVisible())
    assert.ok(!(await page.locator('#viewer').isVisible()))
    assert.ok(!(await page.locator('#go2-stage').isVisible()))
    assert.ok(await page.locator('#train').isDisabled())
    assert.equal(new URL(page.url()).searchParams.get('robot'), 'g1')
  }
  await page.goto(url)
  await state('#status', 'ready')
  await choose()
  assert.equal(await page.locator('#go2-stage, #go2-rail').count(), 0)
  const initial = await sample()
  assert.ok(Math.abs(initial.height - 0.792) < 0.002 && initial.feet === 2 && initial.pads === 8)
  if (process.env.G1_SCREENSHOT) await page.screenshot({ path: process.env.G1_SCREENSHOT })
  const violations = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  await page.locator('#theme').click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  if (process.env.G1_DARK_SCREENSHOT) await page.screenshot({ path: process.env.G1_DARK_SCREENSHOT })
  await page.locator('#theme').click()
  await page.locator('#g1-grid').click()
  assert.equal(await page.locator('#g1-grid').getAttribute('aria-pressed'), 'false')
  await page.locator('#g1-grid').click()
  await page.locator('#g1-camera').click()
  console.log('G1 model, themes, accessibility and camera verified')
  await page.locator('#g1-crouch').click()
  await state('#g1-state', 'running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#g1-time').textContent) > 0.2)
  await page.locator('#g1-pause').click()
  await state('#g1-state', 'paused')
  const pause = await metric('#g1-time')
  await page.waitForTimeout(300)
  assert.equal(await metric('#g1-time'), pause)
  await page.locator('#g1-pause').click()
  await state('#g1-state', 'done')
  const squat = await sample()
  assert.ok(
    Math.abs(squat.height - 0.76) < 0.003 && squat.feet === 2 && squat.pads === 8 && squat.time === 3,
  )
  console.log('Squat', squat)
  await page.locator('#g1-stand').click()
  await state('#g1-state', 'done')
  const stand = await sample()
  assert.ok(
    Math.abs(stand.height - 0.792) < 0.002 && stand.feet === 2 && stand.pads === 8 && stand.time === 6,
  )
  console.log('Return', stand)
  await page.locator('#g1-crouch').click()
  await state('#g1-state', 'running')
  await page.locator('#select-go2').click()
  await state('#model-state', 'ready')
  assert.equal(await page.locator('#go2-canvas').getAttribute('data-visual-triangles'), '398432')
  assert.ok(await page.locator('#go2-stage').isVisible())
  assert.ok(!(await page.locator('#g1-stage').isVisible()))
  await choose()
  assert.equal((await sample()).time, 0)
  await page.locator('[data-robot=quad]').click()
  await state('#status', 'ready')
  assert.ok(await page.locator('#prompt').isVisible())
  assert.ok(await page.locator('#train').isEnabled())
  await page.locator('#prompt').fill('stand')
  await page.locator('#run').click()
  await state('#status', 'done')
  await choose()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.ok(await page.locator('#g1-canvas').isVisible())
    if (width === 390 && process.env.G1_MOBILE_SCREENSHOT)
      await page.screenshot({ path: process.env.G1_MOBILE_SCREENSHOT, fullPage: true })
  }
  await page.goto(url + '?robot=g1')
  await state('#g1-state', 'ready')
  assert.equal(await page.locator('#select-g1').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        initial,
        squat,
        stand,
        pause,
        renderedBodies: 30,
        visualTriangles: 393270,
        positionServos: 29,
        actualGo2Switch: true,
        languageRobotSwitch: true,
        returnToFreshG1: true,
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
