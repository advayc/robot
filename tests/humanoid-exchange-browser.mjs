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
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, acceptDownloads: true }),
    errors = []
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return r.continue()
    errors.push(u.href)
    return r.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(150000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(url + 'humanoid-pass')
  await page.waitForFunction(
    () => document.querySelector('#pass-status')?.dataset.state === 'ready',
    null,
    { polling: 200, timeout: 150000 },
  )
  assert.equal(await page.locator('#pass-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.match(await page.locator('#pass-exchange-evidence').innerText(), /5\/12/)
  console.log('Actual exchange route ready')
  for (const active of [true, true, false]) {
    await page
      .getByRole('button', { name: active ? 'Run two-touch exchange' : 'Run active pass', exact: true })
      .click()
    await page.waitForFunction(
      () => document.querySelector('#pass-status')?.dataset.state === 'done',
      null,
      { polling: 200, timeout: 150000 },
    )
    const dl = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download measured run' }).click()
    const r = JSON.parse(await readFile(await (await dl).path(), 'utf8')).result
    assert.equal(r.exchange.success, active)
    assert.ok(r.recovered)
    assert.deepEqual(r.minFeet, [2, 2])
    assert.deepEqual(r.endPads, [8, 8])
    if (active) {
      assert.deepEqual(
        r.exchange.crossings.map((x) => x.step),
        [631, 768],
      )
      assert.equal(r.exchange.firstReceiverStep, 698)
      assert.equal(r.exchange.firstSenderAfterReceiverStep, 766)
      assert.equal(r.exchange.outboundFreeFlight.samples, 24)
      assert.equal(r.exchange.returnFreeFlight.samples, 51)
      assert.ok(
        r.exchange.outboundFreeFlight.gravityVerified && r.exchange.returnFreeFlight.gravityVerified,
      )
      assert.equal(r.firstFloor.step, 1878)
    } else assert.equal(r.exchange.crossings.length, 1)
    console.log(
      active ? 'Actual repeated two-touch exchange verified' : 'Actual fixed-Coral negative verified',
    )
  }
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('img[src*="humanoid-exchange.svg"]').evaluate((i) => i.decode())
  const scene = await (await fetch(url + 'media/diagrams/humanoid-exchange.excalidraw')).json()
  assert.equal(scene.type, 'excalidraw')
  assert.ok(scene.elements.some((e) => e.type === 'arrow'))
  assert.ok(scene.elements.some((e) => e.type === 'text'))
  assert.deepEqual(errors, [])
  console.log(
    'Actual browser two active transfers, matched fixed-guard, export, mobile, diagram all verified.',
  )
} finally {
  await browser?.close()
  await server.close()
}
