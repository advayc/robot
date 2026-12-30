import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import {
  assertAccessible,
  assertMobile,
  waitForLearnedState,
  startAndCheckPause,
} from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 1160, height: 900 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 180000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const s = (id) => page.locator('#learned-' + id),
    tx = (id) => s(id).textContent(),
    num = async (id) => parseFloat(await tx(id))
  const state = (expected) => waitForLearnedState(page, expected)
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
  await assertLaunch(3, 'sidestep', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
  if (process.env.FOAM_READY)
    await page.locator('.learned-stage').screenshot({ path: process.env.FOAM_READY })
  await startAndCheckPause(page)
  if (process.env.FOAM_MOVE)
    await page.locator('.learned-stage').screenshot({ path: process.env.FOAM_MOVE })
  await s('pause').click()
  await state('done')
  await assertLaunch(3, 'sidestep', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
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
  await assertLaunch(3, 'neutral', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
  await s('start').click()
  await state('done')
  await assertLaunch(3, 'neutral', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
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
  await assertAccessible(page)
  await assertMobile(page, s('start'))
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
})
