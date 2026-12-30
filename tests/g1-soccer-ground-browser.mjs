import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import {
  assertAccessible,
  assertMobile,
  waitForLearnedState,
  startAndCheckPause,
} from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 1050, height: 850 },
  deviceScaleFactor: 1,
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 240000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const s = (id) => page.locator('#learned-' + id),
    tx = (id) => s(id).textContent(),
    num = async (id) => parseFloat(await tx(id))
  const state = (expected) => waitForLearnedState(page, expected)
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
  await startAndCheckPause(page)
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
  await assertAccessible(page)
  await assertMobile(page, s('start'))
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
})
