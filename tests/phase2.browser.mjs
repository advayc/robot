// Focused user-entry-point test for Phase 2: built app, real model worker and WebGL camera.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 800 }, reducedMotion: 'reduce' })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(45000)
  const state = async (st) => {
    await page.waitForFunction(
      (st) => {
        const value = document.querySelector('#status').dataset.state
        return value === st || value === 'error'
      },
      st,
      { timeout: 240000 },
    )
    assert.equal(
      await page.locator('#status').getAttribute('data-state'),
      st,
      await page.textContent('#problem'),
    )
  }
  const coord = async () =>
    Promise.all(['coord-a', 'coord-b'].map(async (id) => parseFloat(await page.textContent('#' + id))))
  await page.goto(server.resolvedUrls.local[0])
  await state('ready')
  // Skip optional ambient occlusion on headless software GPU; the policy's camera remains active.
  await page.click('[data-panel=guide]')
  await page.locator('#quality').uncheck()
  await page.click('#guide .back')
  if (!process.env.PHASE2_DETOUR_ONLY) {
    await page.selectOption('#speed', '1')
    await page.fill('#prompt', 'walk to green then wave')
    await page.click('#run')
    await page.waitForFunction(() => parseFloat(document.querySelector('#time').textContent) > 0.15)
    const before = parseFloat(await page.textContent('#time'))
    await page.fill('#prompt', 'walk to blue then wave')
    assert.equal((await page.textContent('#run')).trim(), 'Redirect')
    assert.equal(await page.isDisabled('#run'), false)
    await page.click('#run')
    await page.selectOption('#speed', '4')
    await state('done')
    const xy = await coord()
    assert.ok(
      Math.hypot(xy[0] + 0.431 * 0.46, xy[1] + 0.2 * 0.46) < 0.035,
      'Redirected route missed blue: ' + xy,
    )
    assert.ok(parseFloat(await page.textContent('#time')) > before)
    assert.match(await page.textContent('#activity'), /2 actions completed/)
    console.log('Real simulator redirected to blue without resetting time:', xy)
  }
  await page.selectOption('#speed', '4')
  await page.click('#reset')
  await state('ready')
  await page.click('#map')
  assert.equal(await page.locator('[data-view=top]').getAttribute('aria-pressed'), 'true')
  const box = await page.locator('#scene').boundingBox()
  const scale = box.height / (2 * Math.tan((27 * Math.PI) / 360) * 4.65)
  const screen = (x, y) => [box.x + box.width / 2 + x * scale, box.y + box.height / 2 - y * scale]
  const drag = async (from, to) => {
    await page.mouse.move(...screen(...from))
    await page.mouse.down()
    await page.mouse.move(...screen(...to), { steps: 10 })
    await page.mouse.up()
  }
  await drag([0.278, 0.183], [0.78, 0])
  await drag([-0.431, -0.2], [0.39, 0])
  await page.fill('#prompt', 'walk to red avoiding blue then wave')
  await page.click('#run')
  try {
    await state('done')
  } catch (error) {
    console.error(
      'Detour app state:',
      await page.locator('#status').getAttribute('data-state'),
      await page.textContent('#problem'),
      await page.textContent('#activity'),
      await coord(),
    )
    throw error
  }
  const detoured = await coord()
  assert.ok(
    Math.hypot(detoured[0] - 0.78 * 0.46, detoured[1]) < 0.035,
    'Keep-clear route missed red: ' + detoured,
  )
  console.log('Real browser completed the keep-clear route:', detoured)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.httpServer.close()
}
