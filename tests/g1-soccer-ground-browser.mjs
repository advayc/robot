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
    viewport: { width: 1050, height: 850 },
    deviceScaleFactor: 1,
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
  page.setDefaultTimeout(240000)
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
  const read = async () => ({
    status: await tx('status'),
    time: await num('time'),
    forwardBall: await num('distance'),
    episodes: await num('ball-contact'),
    floorTicks: await num('ball-floor'),
    otherContact: await tx('other-contact'),
    feet: await tx('contacts'),
    force: await num('force'),
    tilt: await num('tilt'),
  })
  const choose = async (mode) => {
    await page.locator('[data-soccer="' + mode + '"]').click()
    await state('ready')
    assert.equal(await num('time'), 0)
  }
  const snap = async (key) => {
    if (process.env[key]) await page.locator('.learned-stage').screenshot({ path: process.env[key] })
  }
  await page.goto(url + 'arena/soccer')
  await state('ready')
  assert.equal(await s('canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await s('canvas').getAttribute('data-mapped-bodies'), '30')
  assert.equal(await s('scenario').inputValue(), '0')
  await snap('SOCCER_READY')
  await s('start').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#learned-time').textContent) >= 0.4)
  await s('pause').click()
  await state('paused')
  const before = await num('time')
  await page.waitForTimeout(250)
  assert.equal(await num('time'), before)
  await s('pause').click()
  await state('done')
  const shortPass = await read()
  assert.match(shortPass.status, /Short pass · physical recovery/)
  assert.equal(shortPass.time, 5)
  assert.ok(shortPass.forwardBall > 0.25 && shortPass.forwardBall < 0.6)
  assert.equal(shortPass.episodes, 1)
  assert.equal(shortPass.otherContact, 'none')
  assert.match(shortPass.feet, /● ●/)
  await snap('SOCCER_PASS')
  await choose('neutral')
  await s('render').click()
  assert.equal(await tx('render-status'), '3D frozen · physics continues')
  assert.ok(await s('frozen-view').isVisible())
  await s('start').click()
  await state('done')
  await s('render').click()
  assert.equal(await tx('render-status'), '3D live')
  assert.equal(await s('frozen-view').isVisible(), false)
  const neutral = await read()
  assert.match(neutral.status, /Neutral · no foot contact/)
  assert.equal(neutral.time, 5)
  assert.equal(neutral.episodes, 0)
  assert.equal(neutral.otherContact, 'none')
  assert.ok(Math.abs(neutral.forwardBall) < 0.01)
  await choose('close-dribble')
  await s('start').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#learned-time').textContent) >= 0.4)
  await s('render').click()
  assert.equal(await tx('render-status'), '3D frozen · physics continues')
  await state('done')
  await s('render').click()
  assert.equal(await tx('render-status'), '3D live')
  const dribble = await read()
  assert.match(dribble.status, /Close dribble · physical recovery/)
  assert.equal(dribble.time, 7)
  assert.ok(dribble.forwardBall >= 0.65 && dribble.forwardBall < 0.85)
  assert.ok(dribble.episodes >= 6)
  assert.equal(dribble.otherContact, 'none')
  assert.match(dribble.feet, /● ●/)
  await snap('SOCCER_DRIBBLE')
  await s('scenario').selectOption({ value: '16' })
  await state('ready')
  assert.equal(await s('scenario').inputValue(), '16')
  await s('render').click()
  await s('start').click()
  await state('done')
  await s('render').click()
  assert.equal(await tx('render-status'), '3D live')
  const incomplete = await read()
  assert.match(incomplete.status, /Incomplete physical skill/)
  assert.equal(incomplete.time, 7)
  assert.ok(incomplete.forwardBall < 0.65 && incomplete.forwardBall > 0.6)
  assert.ok(incomplete.episodes >= 6)
  assert.equal(incomplete.otherContact, 'none')
  await snap('SOCCER_INCOMPLETE')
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
        shortPass,
        neutral,
        dribble,
        incomplete,
        pausedWithoutAdvancing: true,
        renderPausedPhysicsContinuesAndRedraws: true,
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
