import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return route.continue()
    errors.push(u.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(180000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`)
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
  await page.locator('#bd-mode').selectOption('active')
  await page.waitForFunction(() => document.querySelector('#bd-canvas')?.dataset.players === '1')
  assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '14')
  assert.equal(await canvas.getAttribute('data-actual-palms'), '2')
  assert.equal(await canvas.getAttribute('data-mapped-cad-bodies'), '44')
  assert.equal(await canvas.getAttribute('data-physics-hz'), '2000')
  await page.waitForFunction(() => document.querySelector('.arena-diagram img')?.naturalWidth > 0)
  assert.deepEqual(
    (await page.locator('.arena-sports a').allTextContents()).map((t) => t.trim()),
    ['Basketball', 'Badminton', 'Table tennis', 'Volleyball', 'Dodgeball', 'Penalties'],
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
  await page.locator('.practice-notes summary').click()
  await page.locator('#bd-command').fill('return the shuttle')
  await page.locator('#bd-command-run').click()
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
  assert.deepEqual(errors, [])
  console.log(
    'G1 side-on badminton browser: actual articulated fingers, exact free racket and shuttle, active legal return, passive control, corrected grip on Lob 06, energy and recovery, honest live timing, offline assets, mobile layout.',
  )
} finally {
  await browser.close()
  await server.close()
}
