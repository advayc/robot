import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, acceptDownloads: true })
  const errors = []
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return r.continue()
    errors.push(u.href)
    return r.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(120000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(url + 'humanoid-defense')
  await page.waitForFunction(
    () => document.querySelector('#humanoid-status')?.dataset.state === 'standing',
    null,
    { polling: 200, timeout: 120000 },
  )
  console.log('ready; original mesh mapped')
  assert.match(await page.title(), /Humanoid volleyball defense/)
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-visual-triangles'), '786540')
  assert.match(await page.locator('#humanoid-evidence').innerText(), /0.212 s/)
  assert.equal(await page.getByRole('button', { name: '2 · Release practice ball' }).isDisabled(), true)
  await page.getByRole('button', { name: '1 · Ready stance' }).click()
  await page.waitForFunction(() => parseFloat(document.querySelector('#humanoid-time').textContent) > 0.1)
  await page.getByRole('button', { name: 'Pause' }).click()
  const t = await page.locator('#humanoid-time').innerText()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#humanoid-time').innerText(), t)
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'ready')
  console.log('guard complete')
  await page.getByRole('button', { name: '2 · Release practice ball' }).click()
  await page.waitForFunction(
    () => document.querySelector('#humanoid-status')?.dataset.state === 'contacted',
  )
  console.log('real contact recorded')
  assert.equal(await page.locator('#humanoid-contact').innerText(), 'Blue left hand')
  if (process.env.HUMANOID_SCREENSHOT)
    await page.screenshot({ path: process.env.HUMANOID_SCREENSHOT, fullPage: true })
  await page.getByRole('button', { name: '3 · Recover upright' }).click()
  await page.waitForFunction(() => document.querySelector('#humanoid-status')?.dataset.state === 'done')
  assert.match(await page.locator('#humanoid-blue').innerText(), /2\/2.*8\/8/)
  assert.match(await page.locator('#humanoid-coral').innerText(), /2\/2.*8\/8/)
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download measured run' }).click()
  const run = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'))
  assert.equal(run.phases[2].firstHandContact.geom, 'a_left_rubber_hand_contact')
  assert.equal(run.phases[2].firstHandContact.step, 106)
  assert.ok(run.phases[2].contactGeometries.includes('floor'))
  assert.ok(run.phases[3].end.heights.every((h) => Math.abs(h - 0.792) < 0.015))
  await page.getByRole('button', { name: 'Side', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Side', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelector('#humanoid-status')?.dataset.state === 'standing',
    null,
    { polling: 200, timeout: 120000 },
  )
  assert.equal(await page.locator('#humanoid-time').innerText(), '0.00 s')
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('img[src*="humanoid-defense.svg"]').evaluate((img) => img.decode())
  const source = await (await fetch(url + 'media/diagrams/humanoid-defense.excalidraw')).json()
  assert.equal(source.type, 'excalidraw')
  assert.ok(source.elements.some((e) => e.type === 'arrow'))
  assert.ok(source.elements.some((e) => e.type === 'text'))
  assert.deepEqual(errors, [])
  console.log(
    'Actual static paired G1 route: 60 mapped links/786540 official triangles, guarded motion, released ball hand/floor contact step 106, upright recovery, export, reset, camera, dark/mobile and editable diagram verified.',
  )
} finally {
  await browser?.close()
  await server.close()
}
