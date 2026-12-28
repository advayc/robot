import assert from 'node:assert/strict'
import { chromium } from 'playwright'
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
  await page.goto(url + 'arena/table-tennis?seed=3&drill=rally')
  const court = page.locator('#court')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#match-state')?.dataset.state),
  )
  assert.equal(
    await page.locator('#match-state').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
  assert.equal(await court.getAttribute('data-players'), '2')
  assert.equal(await court.getAttribute('data-physics-hz'), '480')
  assert.equal(await page.locator('#tt-format').inputValue(), 'rally')
  assert.equal(await page.locator('#tt-canvas').count(), 0)
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'finished')
  assert.ok(Number(await court.getAttribute('data-hits')) >= 3)
  const score = () => page.locator('.teams strong').allTextContents()
  const result = await score()
  assert.equal(
    result.map(Number).reduce((a, b) => a + b),
    1,
  )
  await page.locator('#match-replay').click()
  await page.waitForFunction(() => document.querySelector('#match-state')?.dataset.state === 'replay')
  await page.locator('#play').click()
  assert.equal(await page.locator('#match-state').getAttribute('data-state'), 'paused')
  await page.locator('#match-replay').click()
  assert.deepEqual(await score(), result)
  await page.locator('#tt-format').selectOption('5')
  assert.deepEqual(await score(), ['0', '0'])
  for (const name of ['Follow', 'Overhead', 'Orbit', 'Court']) {
    await page.getByRole('button', { name, exact: true }).click()
    assert.equal(await court.getAttribute('data-camera'), name.toLowerCase())
  }
  await page.setViewportSize({ width: 320, height: 740 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 800 })
  console.log(
    'Table tennis singles, scoring, replay, match formats, camera modes and mobile width verified',
  )
  await page.goto(url + 'arena/table-tennis?mode=lab')
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#tt-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#tt-status').getAttribute('data-state'),
    'ready',
    await page.locator('#tt-error').textContent(),
  )
  const canvas = page.locator('#tt-canvas')
  assert.equal(await canvas.getAttribute('data-actual-finger-bodies'), '14')
  assert.equal(await canvas.getAttribute('data-actual-palms'), '2')
  assert.equal(await canvas.getAttribute('data-mapped-cad-bodies'), '28')
  assert.equal(await canvas.getAttribute('data-physics-hz'), '4000')
  await page.waitForFunction(() => document.querySelector('.arena-diagram img')?.naturalWidth > 0)
  if (process.env.TABLE_TENNIS_SCREENSHOT)
    await page.screenshot({ path: process.env.TABLE_TENNIS_SCREENSHOT })
  await page.locator('#tt-start').click()
  await page.waitForFunction(() => document.querySelector('#tt-status')?.dataset.state === 'finished')
  assert.equal(await page.locator('#tt-score').textContent(), '1')
  assert.equal(await canvas.getAttribute('data-scored'), 'true')
  assert.equal(await canvas.getAttribute('data-energy-valid'), 'true')
  assert.equal(await canvas.getAttribute('data-grip-retained'), 'true')
  assert.equal(await canvas.getAttribute('data-recovered'), 'true')
  assert.match(await page.locator('#tt-speed').textContent(), /Measured · [0-9.]+×/)
  assert.equal(await page.locator('#tt-time').textContent(), '3.00 s')
  console.log('actual measured browser solver:', await page.locator('#tt-speed').textContent())
  await page.locator('#tt-mode').selectOption('passive')
  await page.locator('#tt-start').click()
  await page.waitForFunction(() => document.querySelector('#tt-attempts')?.textContent === '2')
  assert.equal(await page.locator('#tt-score').textContent(), '1')
  assert.equal(await canvas.getAttribute('data-scored'), 'false')
  await page.locator('#tt-mode').selectOption('active')
  await page.locator('#tt-feed').selectOption('9')
  await page.locator('#tt-command').fill('return the ball')
  await page.locator('#tt-command-run').click()
  await page.waitForFunction(() => document.querySelector('#tt-attempts')?.textContent === '3')
  assert.equal(await page.locator('#tt-score').textContent(), '1')
  assert.equal(await canvas.getAttribute('data-scored'), 'false')
  assert.equal(await canvas.getAttribute('data-recovered'), 'true')
  await page.locator('#tt-player').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'G1 table-tennis browser: actual articulated fingers, active legal return, passive control, authentic miss, energy and recovery, honest live timing, offline assets, mobile layout.',
  )
} finally {
  await browser.close()
  await server.close()
}
