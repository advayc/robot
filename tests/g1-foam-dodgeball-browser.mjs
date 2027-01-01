import assert from 'node:assert/strict'
import { finishLearnedSport, startAndCheckPause, withLearnedPage } from './g1-browser-checks.mjs'

const options = {
  path: 'arena/dodgeball/footwork',
  viewport: { width: 1160, height: 900 },
  timeout: 180000,
}

await withLearnedPage(options, async ({ page, errors, control, text, number, state, snap }) => {
  const assertLaunch = async (lane, mode, position, velocity) => {
    assert.equal(await control('scenario').inputValue(), String(lane))
    assert.equal(await control('canvas').getAttribute('data-launch-lane'), String(lane))
    assert.equal(await control('canvas').getAttribute('data-launch-mode'), mode)
    assert.deepEqual(JSON.parse(await control('canvas').getAttribute('data-launch-position')), position)
    assert.deepEqual(JSON.parse(await control('canvas').getAttribute('data-launch-velocity')), velocity)
    assert.equal(await page.locator('[data-defense="' + mode + '"]').getAttribute('aria-pressed'), 'true')
  }
  const read = async () => ({
    state: await text('status'),
    launchLane: Number(await control('canvas').getAttribute('data-launch-lane')),
    launchMode: await control('canvas').getAttribute('data-launch-mode'),
    launchPosition: JSON.parse(await control('canvas').getAttribute('data-launch-position')),
    launchVelocity: JSON.parse(await control('canvas').getAttribute('data-launch-velocity')),
    time: await number('time'),
    lateral: await number('distance'),
    bodyContactTicks: await number('ball-contact'),
    floorContactTicks: await number('ball-floor'),
    feet: await text('contacts'),
    force: await number('force'),
    tilt: await number('tilt'),
  })
  await control('scenario').selectOption({ value: '3' })
  await assertLaunch(3, 'sidestep', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
  await snap(process.env.FOAM_READY)
  await startAndCheckPause(page)
  await snap(process.env.FOAM_MOVE)
  await control('pause').click()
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
  await snap(process.env.FOAM_END)
  await page.locator('[data-defense="neutral"]').click()
  await state('ready')
  assert.equal(await number('time'), 0)
  await assertLaunch(3, 'neutral', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
  await control('start').click()
  await state('done')
  await assertLaunch(3, 'neutral', [1.45, 0.045, 0.0889], [-0.8, 0, 0])
  const neutral = await read()
  assert.match(neutral.state, /physical contact/)
  assert.equal(neutral.time, 5)
  assert.equal(neutral.bodyContactTicks, 75)
  assert.ok(Math.abs(neutral.lateral) < 0.02)
  await control('scenario').selectOption({ value: '0' })
  await state('ready')
  await control('start').click()
  await state('done')
  const naturallyPassed = await read()
  assert.match(naturallyPassed.state, /passed naturally/)
  assert.equal(naturallyPassed.bodyContactTicks, 0)
  await finishLearnedSport(page, errors, { avoided, neutral, naturallyPassed })
})
