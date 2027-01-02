import assert from 'node:assert/strict'
import { finishLearnedSport, startAndCheckPause, withLearnedPage } from './g1-browser-checks.mjs'

const options = {
  path: 'arena/soccer',
  viewport: { width: 1050, height: 850 },
  deviceScaleFactor: 1,
  timeout: 240000,
}

await withLearnedPage(options, async ({ page, errors, control, text, number, state, snap }) => {
  const read = async () => ({
    status: await text('status'),
    time: await number('time'),
    forwardBall: await number('distance'),
    episodes: await number('ball-contact'),
    floorTicks: await number('ball-floor'),
    otherContact: await text('other-contact'),
    feet: await text('contacts'),
    force: await number('force'),
    tilt: await number('tilt'),
  })
  const choose = async (mode) => {
    await page.locator('[data-soccer="' + mode + '"]').click()
    await state('ready')
    assert.equal(await number('time'), 0)
  }
  assert.equal(await control('scenario').inputValue(), '0')
  await snap(process.env.SOCCER_READY)
  await startAndCheckPause(page)
  await control('pause').click()
  await state('done')
  const shortPass = await read()
  assert.match(shortPass.status, /Short pass · physical recovery/)
  assert.equal(shortPass.time, 5)
  assert.ok(shortPass.forwardBall > 0.25 && shortPass.forwardBall < 0.6)
  assert.equal(shortPass.episodes, 1)
  assert.equal(shortPass.otherContact, 'none')
  assert.match(shortPass.feet, /● ●/)
  await snap(process.env.SOCCER_PASS)
  await choose('neutral')
  await control('render').click()
  assert.equal(await text('render-status'), '3D frozen · physics continues')
  assert.ok(await control('frozen-view').isVisible())
  await control('start').click()
  await state('done')
  await control('render').click()
  assert.equal(await text('render-status'), '3D live')
  assert.equal(await control('frozen-view').isVisible(), false)
  const neutral = await read()
  assert.match(neutral.status, /Neutral · no foot contact/)
  assert.equal(neutral.time, 5)
  assert.equal(neutral.episodes, 0)
  assert.equal(neutral.otherContact, 'none')
  assert.ok(Math.abs(neutral.forwardBall) < 0.01)
  await choose('close-dribble')
  await control('start').click()
  await state('running')
  await page.waitForFunction(() => parseFloat(document.querySelector('#learned-time').textContent) >= 0.4)
  await control('render').click()
  assert.equal(await text('render-status'), '3D frozen · physics continues')
  await state('done')
  await control('render').click()
  assert.equal(await text('render-status'), '3D live')
  const dribble = await read()
  assert.match(dribble.status, /Close dribble · physical recovery/)
  assert.equal(dribble.time, 7)
  assert.ok(dribble.forwardBall >= 0.65 && dribble.forwardBall < 0.85)
  assert.ok(dribble.episodes >= 6)
  assert.equal(dribble.otherContact, 'none')
  assert.match(dribble.feet, /● ●/)
  await snap(process.env.SOCCER_DRIBBLE)
  await control('scenario').selectOption({ value: '16' })
  await state('ready')
  assert.equal(await control('scenario').inputValue(), '16')
  await control('render').click()
  await control('start').click()
  await state('done')
  await control('render').click()
  assert.equal(await text('render-status'), '3D live')
  const incomplete = await read()
  assert.match(incomplete.status, /Incomplete physical skill/)
  assert.equal(incomplete.time, 7)
  assert.ok(incomplete.forwardBall < 0.65 && incomplete.forwardBall > 0.6)
  assert.ok(incomplete.episodes >= 6)
  assert.equal(incomplete.otherContact, 'none')
  await snap(process.env.SOCCER_INCOMPLETE)
  await finishLearnedSport(page, errors, {
    shortPass,
    neutral,
    dribble,
    incomplete,
    renderPausedPhysicsContinuesAndRedraws: true,
  })
})
