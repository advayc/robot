import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1280, height: 800 },
  reducedMotion: 'reduce',
  chromeExecutable: process.env.CHROME_EXECUTABLE,
  timeout: 180000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.goto(url + 'arena/table-tennis')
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
  assert.equal(await canvas.getAttribute('data-actual-contact'), 'true')
  await page.locator('#tt-player').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'G1 table-tennis browser: actual articulated fingers, active legal return, passive control, authentic miss, energy and recovery, honest live timing, offline assets, mobile layout.',
  )
})
