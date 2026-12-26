import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview()
const url = server.resolvedUrls.local[0]
const origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1230, height: 900 }, acceptDownloads: true })
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return route.continue()
    errors.push('external request ' + u.href)
    return route.abort()
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(url + 'training')
  await page.getByRole('heading', { name: 'Train. Measure. Repeat.' }).waitFor()
  assert.match(await page.title(), /Training lab/i)
  assert.match(await page.locator('.lab-metrics').innerText(), /16\/16/)
  if (process.env.TRAINING_LAB_SCREENSHOT) {
    await page.screenshot({ path: process.env.TRAINING_LAB_SCREENSHOT, fullPage: true })
  }
  await page.getByLabel('Recorded experiment').selectOption('multi')
  assert.match(await page.locator('.lab-metrics').innerText(), /56\/56/)
  await page.getByLabel('Recorded experiment').selectOption('biped4')
  assert.match(await page.locator('.lab-metrics').innerText(), /15\/16/)
  await page.getByLabel('Physics backend').selectOption('cpu')
  await page.getByLabel('PyTorch device').selectOption('cpu')
  await page.getByLabel('Parallel worlds').fill('65')
  assert.equal(await page.getByRole('button', { name: 'Download Colab notebook' }).isDisabled(), true)
  await page.getByLabel('Parallel worlds').fill('4')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Colab notebook' }).click()
  const nb = JSON.parse(await readFile(await (await download).path(), 'utf8'))
  assert.ok(nb.cells.some((c) => c.source.join('').includes('"--worlds","4"')))
  await page.getByLabel('Load config').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"kind":"bad"}'),
  })
  await page.getByRole('status').filter({ hasText: 'Import rejected' }).waitFor()
  await page
    .getByLabel('Evaluation report')
    .setInputFiles('reports/locomotion/quad-t4-ppo-evaluation.json')
  await page.getByRole('status').filter({ hasText: 'Report structure and counts checked' }).waitFor()
  assert.match(await page.locator('.lab-provenance').innerText(), /self|structural/)
  await page
    .getByLabel('Manifest and ONNX')
    .setInputFiles([
      'public/policies/locomotion/quad-t4/quad-ppo.json',
      'public/policies/locomotion/quad-t4/quad-ppo.onnx',
    ])
  await page.getByRole('status').filter({ hasText: 'Matching SHA-256' }).waitFor()
  await page.getByLabel('Checkpoint fingerprint', { exact: false }).count()
  await page.getByLabel('Checkpoint', { exact: true }).setInputFiles({
    name: 'local.pt',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('checkpoint bytes'),
  })
  await page.getByRole('status').filter({ hasText: 'Checkpoint fingerprinted only' }).waitFor()
  await page.locator('img[src="/media/diagrams/training-lab.svg"]').evaluate((img) => img.decode())
  const diagram = await (await fetch(url + 'media/diagrams/training-lab.excalidraw')).json()
  assert.equal(diagram.type, 'excalidraw')
  assert.ok(diagram.elements.some((e) => e.type === 'arrow'))
  assert.ok(diagram.elements.some((e) => e.type === 'text'))
  await page.getByRole('button', { name: 'Toggle color theme' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile width')
  assert.deepEqual(errors, [])
  console.log(
    'Training lab static Next route, true evidence, export, invalid import, matching pair, checkpoint hash, diagram, theme and mobile verified.',
  )
} finally {
  await browser.close()
  await server.close()
}
