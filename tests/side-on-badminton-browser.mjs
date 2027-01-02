import assert from 'node:assert/strict'
import AxeBuilder from '@axe-core/playwright'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1280, height: 800 },
  reducedMotion: 'reduce',
  chromeExecutable: process.env.CHROME_EXECUTABLE,
  timeout: 180000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const actor = '**/velocity.onnx'
  const wasm = '**/ort-wasm*.wasm*'
  const requests = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('/velocity.onnx') || path.includes('/ort-wasm')) requests.push(path)
  })
  await page.goto(url + 'arena/badminton-return')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#bd-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#bd-status').getAttribute('data-state'),
    'ready',
    await page.locator('#bd-error').textContent(),
  )
  const canvas = page.locator('#bd-canvas')
  assert.equal(await canvas.getAttribute('data-equipment-visual'), 'open-16-feather-shuttle-woven-racket')
  assert.equal(await page.locator('#bd-mode').inputValue(), 'game')
  assert.equal(await page.locator('#bd-status').textContent(), 'Blue serves · Right')
  assert.equal(await page.locator('#bd-stage').textContent(), 'Game to 21')
  assert.equal(await canvas.getAttribute('data-players'), '2')
  assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '28')
  assert.equal(await canvas.getAttribute('data-mapped-cad-bodies'), '88')
  if (process.env.SIDE_ON_BADMINTON_SCREENSHOT)
    await page.screenshot({ path: process.env.SIDE_ON_BADMINTON_SCREENSHOT })
  const endOfPoint = (seed) =>
    page.waitForFunction(
      (expected) =>
        document.querySelector('#bd-canvas')?.dataset.seed === String(expected) &&
        document.querySelector('#bd-status')?.dataset.state === 'finished',
      seed,
      { polling: 40 },
    )
  const score = () =>
    page.locator('#bd-score, #bd-misses').evaluateAll((nodes) => nodes.map((n) => Number(n.textContent)))
  await page.locator('#bd-orange').click()
  await page.locator('#bd-start').click()
  await page.waitForFunction(
    () => document.querySelector('#bd-contact')?.textContent === 'Jump smash',
    undefined,
    { polling: 30 },
  )
  assert.equal(await page.locator('#bd-orange').getAttribute('aria-pressed'), 'true')
  await endOfPoint(1)
  const firstWinner = Number(await canvas.getAttribute('data-winner'))
  const serverName = ['Blue', 'Orange'][firstWinner]
  assert.deepEqual(await score(), firstWinner === 0 ? [1, 0] : [0, 1])
  assert.equal(await page.locator('#bd-stage').textContent(), `${serverName} serves · Left`)
  await page.waitForFunction(
    (expected) =>
      document.querySelector('#bd-canvas')?.dataset.seed === '35180' &&
      document.querySelector('#bd-status')?.textContent === expected,
    `${serverName} · serve`,
    { polling: 40 },
  )
  await page.locator('#bd-court').click()
  await endOfPoint(35180)
  // The break lasts two seconds. Avoid waiting for two more WebGL frames
  // for Playwright's pointer stability check before dispatching the click.
  await page.locator('#bd-pause').evaluate((button) => button.click())
  assert.equal(await page.locator('#bd-status').getAttribute('data-state'), 'paused')
  const [blue, orange] = await score()
  assert.equal(blue + orange, 2)
  await page.waitForTimeout(2100)
  assert.equal(await canvas.getAttribute('data-seed'), '35180')
  await page.locator('#bd-pause').click()
  await page.waitForFunction(() => document.querySelector('#bd-canvas')?.dataset.seed === '70359')
  await page.locator('#bd-reset').click()
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'ready')
  assert.deepEqual(await score(), [0, 0])
  await page.locator('#bd-mode').selectOption('quick')
  assert.equal(await page.locator('#bd-stage').textContent(), 'Game to 5')
  await page.setViewportSize({ width: 320, height: 640 })
  for (const id of ['score', 'attempts', 'misses']) assert.ok(await page.locator('#bd-' + id).isVisible())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('#bd-mode').selectOption('rally')
  await page.locator('#bd-start').click()
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'finished')
  const hits = Number(await canvas.getAttribute('data-hits'))
  assert.ok(hits >= 6)
  assert.equal(Number(await page.locator('#bd-attempts').textContent()), hits)
  assert.equal(
    Number(await page.locator('#bd-score').textContent()) +
      Number(await page.locator('#bd-misses').textContent()),
    1,
  )
  assert.ok(Number(await canvas.getAttribute('data-actual-solver-time')) > 5)
  const mode = page.locator('#bd-mode')
  const state = (name) => page.waitForSelector(`#bd-status[data-state="${name}"]`)
  for (const shot of ['serve', 'drive', 'lift', 'backhand', 'clear', 'drop', 'smash', 'net']) {
    await mode.selectOption(shot)
    await state('ready')
  }
  assert.deepEqual(requests, [], 'games and fixed-grip drills need no forehand model')
  await page.locator('#bd-mode').selectOption('active')
  await page.waitForFunction(() => document.querySelector('#bd-canvas')?.dataset.players === '1')
  assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '14')
  assert.equal(await canvas.getAttribute('data-actual-palms'), '2')
  assert.equal(await canvas.getAttribute('data-mapped-cad-bodies'), '44')
  assert.equal(await canvas.getAttribute('data-physics-hz'), '2000')
  await page.waitForFunction(() => document.querySelector('.arena-diagram img')?.naturalWidth > 0)
  assert.deepEqual(
    (await page.locator('#sport option').allTextContents()).map((t) => t.trim()),
    ['Basketball', 'Badminton', 'Table tennis', 'Volleyball', 'Dodgeball', 'Penalties', 'Baseball'],
  )
  await page.locator('#bd-shuttle').click()
  assert.equal(await page.locator('#bd-shuttle').getAttribute('aria-pressed'), 'true')
  await page.locator('#bd-grip-camera').click()
  assert.equal(await page.locator('#bd-grip-camera').getAttribute('aria-pressed'), 'true')
  await page.locator('#bd-slow').check()
  await page.locator('#bd-start').click()
  await page.locator('#bd-pause').click()
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'paused')
  const pausedTime = await canvas.getAttribute('data-actual-solver-time')
  await page.waitForTimeout(160)
  assert.equal(await canvas.getAttribute('data-actual-solver-time'), pausedTime)
  await page.locator('#bd-pause').click()
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'finished')
  assert.equal(await page.locator('#bd-score').textContent(), '1')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await canvas.getAttribute('data-energy-valid'), 'true')
  assert.equal(await canvas.getAttribute('data-grip-retained'), 'true')
  assert.equal(await canvas.getAttribute('data-recovered'), 'true')
  assert.match(await page.locator('#bd-speed').textContent(), /Measured · [0-9.]+×/)
  assert.equal(await page.locator('#bd-time').textContent(), '3.00 s')
  console.log('actual measured browser solver:', await page.locator('#bd-speed').textContent())
  await page.locator('#bd-slow').uncheck()
  await page.locator('#bd-replay').click()
  await page.waitForFunction(
    () => document.querySelector('#bd-status')?.textContent === 'Replay complete',
  )
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await page.locator('#bd-score').textContent(), '1')
  assert.equal(await page.locator('#bd-attempts').textContent(), '1')
  await page.locator('#bd-mode').selectOption('passive')
  assert.ok(await page.locator('#bd-replay').isDisabled())
  await page.locator('#bd-start').click()
  await page.waitForFunction(() => document.querySelector('#bd-attempts')?.textContent === '2')
  assert.equal(await page.locator('#bd-score').textContent(), '1')
  assert.equal(await canvas.getAttribute('data-scored'), 'false')
  await page.locator('#bd-mode').selectOption('active')
  await page.locator('#bd-feed').selectOption('6')
  await page.locator('#prompt').fill('return the shuttle')
  await page.locator('#run').click()
  await page.waitForFunction(() => document.querySelector('#bd-attempts')?.textContent === '3')
  assert.equal(await page.locator('#bd-score').textContent(), '2')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await canvas.getAttribute('data-recovered'), 'true')
  await page.locator('#bd-player').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const violations = (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations
  assert.deepEqual(
    violations.map((v) => v.id),
    [],
  )
  assert.equal(requests.length, 2, 'active, passive, replay and feed changes share one session')
  assert.match(requests[0], /\/velocity\.onnx$/)
  assert.match(requests[1], /\/ort-wasm.*\.wasm\.gz$/)

  // Hold the deep link's download open while switching back to a playable match.
  const gate = Promise.withResolvers()
  await page.route(actor, async (route) => {
    await gate.promise
    await route.abort('connectionreset')
  })
  const loading = page.waitForRequest(actor)
  await page.goto(url + 'arena/badminton-return?drill=forehand')
  await loading
  assert.equal(await mode.inputValue(), 'active')
  assert.equal(await page.locator('#bd-status').getAttribute('data-state'), 'loading')
  assert.ok(await page.locator('#bd-start').isDisabled())
  assert.ok(await page.locator('#bd-pause').isDisabled())
  await mode.selectOption('passive')
  await mode.selectOption('quick')
  await state('ready')
  await page.locator('#bd-start').click()
  await page.waitForFunction(() => Number(document.querySelector('#bd-canvas').dataset.hits) > 0)
  assert.equal(requests.length, 3, 'switching forehands shares the in-flight request')
  gate.resolve()
  await page.locator('#bd-pause').click()
  await state('paused')
  await page.locator('#bd-reset').click()
  await state('ready')

  // A missing actor or failed WASM backend must leave the court and retry usable.
  await mode.selectOption('passive')
  await state('error')
  assert.ok(await mode.isEnabled())
  assert.ok(await page.locator('#bd-start').isDisabled())
  await page.unroute(actor)
  await page.route(wasm, (route) => route.abort('connectionreset'))
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await state('error')
  assert.ok(requests.some((path) => path.endsWith('.wasm')))
  await page.unroute(wasm)
  await page.context().setOffline(true)
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await state('error')
  await mode.selectOption('game')
  await state('ready')
  await page.context().setOffline(false)
  await mode.selectOption('passive')
  await state('ready')
  assert.equal(await canvas.getAttribute('data-players'), '1')
  assert.ok(await page.locator('#bd-start').isEnabled())
  assert.deepEqual(errors, [])
  console.log(
    'G1 side-on badminton browser: actual articulated fingers, exact free racket and shuttle, active legal return, passive control, corrected grip on Lob 06, energy and recovery, honest live timing, offline assets, mobile layout.',
  )
})
