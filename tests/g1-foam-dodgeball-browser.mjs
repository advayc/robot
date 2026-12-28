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
    viewport: { width: 1160, height: 900 },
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
  const s = (id) => page.locator('#learned-' + id),
    tx = (id) => s(id).textContent(),
    num = async (id) => parseFloat(await tx(id))
  const state = async (expected) => {
    await page.waitForFunction(
      (expected) =>
        [expected, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      expected,
    )
    assert.equal(await s('status').getAttribute('data-state'), expected, await tx('error'))
  }
  const assertLaunch = async (lane, mode, position, velocity) => {
    assert.equal(await s('scenario').inputValue(), String(lane))
    assert.equal(await s('canvas').getAttribute('data-launch-lane'), String(lane))
    assert.equal(await s('canvas').getAttribute('data-launch-mode'), mode)
    assert.deepEqual(JSON.parse(await s('canvas').getAttribute('data-launch-position')), position)
    assert.deepEqual(JSON.parse(await s('canvas').getAttribute('data-launch-velocity')), velocity)
    assert.equal(await page.locator('[data-defense="' + mode + '"]').getAttribute('aria-pressed'), 'true')
  }
  const read = async () => ({
    state: await tx('status'),
    launchLane: Number(await s('canvas').getAttribute('data-launch-lane')),
    launchMode: await s('canvas').getAttribute('data-launch-mode'),
    launchPosition: JSON.parse(await s('canvas').getAttribute('data-launch-position')),
    launchVelocity: JSON.parse(await s('canvas').getAttribute('data-launch-velocity')),
    time: await num('time'),
    lateral: await num('distance'),
    bodyContactTicks: await num('ball-contact'),
    floorContactTicks: await num('ball-floor'),
    feet: await tx('contacts'),
    force: await num('force'),
    tilt: await num('tilt'),
  })
  await page.goto(url + 'arena/dodgeball/footwork')
  await state('ready')
  assert.equal(await s('canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await s('canvas').getAttribute('data-mapped-bodies'), '30')
  await s('scenario').selectOption({ value: '3' })
  await assertLaunch(3, 'sidestep', [1.45,.045,.0889],[-.8,0,0])
  if (process.env.FOAM_READY)
    await page.locator('.learned-stage').screenshot({ path: process.env.FOAM_READY })
  await s('start').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#learned-time').textContent) >= 0.4)
  await s('pause').click()
  await state('paused')
  const before = await num('time')
  await page.waitForTimeout(250)
  assert.equal(await num('time'), before)
  if (process.env.FOAM_MOVE)
    await page.locator('.learned-stage').screenshot({ path: process.env.FOAM_MOVE })
  await s('pause').click()
  await state('done')
  await assertLaunch(3, 'sidestep', [1.45,.045,.0889],[-.8,0,0])
  const avoided = await read()
  assert.match(avoided.state, /Lane clear/)
  assert.equal(avoided.time, 5)
  assert.ok(avoided.lateral >= 0.75 && avoided.lateral <= 0.77)
  assert.equal(avoided.bodyContactTicks, 0)
  assert.equal(avoided.floorContactTicks, 1000)
  assert.match(avoided.feet, /● ● · 6\/5 swings/)
  assert.ok(avoided.force <= 35)
  if (process.env.FOAM_END)
    await page.locator('.learned-stage').screenshot({ path: process.env.FOAM_END })
  await page.locator('[data-defense="neutral"]').click()
  await state('ready')
  assert.equal(await num('time'), 0)
  await assertLaunch(3, 'neutral', [1.45,.045,.0889],[-.8,0,0])
  await s('start').click()
  await state('done')
  await assertLaunch(3, 'neutral', [1.45,.045,.0889],[-.8,0,0])
  const neutral = await read()
  assert.match(neutral.state, /physical contact/)
  assert.equal(neutral.time, 5)
  assert.equal(neutral.bodyContactTicks, 75)
  assert.ok(Math.abs(neutral.lateral) < 0.02)
  await s('scenario').selectOption({ value: '0' })
  await state('ready')
  await s('start').click()
  await state('done')
  const naturallyPassed = await read()
  assert.match(naturallyPassed.state, /passed naturally/)
  assert.equal(naturallyPassed.bodyContactTicks, 0)
  await s('reset').click()
  await state('ready')
  assert.equal(await num('time'), 0)
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await s('start').isVisible())
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        avoided,
        neutral,
        naturallyPassed,
        pausedWithoutAdvancing: true,
        mobileWidths: [390, 320],
        axe: 0,
        errors,
      },
      null,
      2,
    ),
  )
  await context.close()
} finally {
  await browser.close()
  await server.close()
}
