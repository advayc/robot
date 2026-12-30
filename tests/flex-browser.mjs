import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1240, height: 840 },
  acceptDownloads: true,
  timeout: 90000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.goto(url + 'flex')
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'ready')
  assert.match(await page.title(), /Deformable physics lab/)
  assert.match(await page.locator('#flex-baselines').innerText(), /26.79 cm/)
  assert.match(await page.locator('#flex-baselines').innerText(), /13.30 cm/)
  await page.getByLabel('Elastic modulus').selectOption('soft')
  await page.getByRole('button', { name: 'Drop ball' }).click()
  await page.waitForFunction(() => parseFloat(document.querySelector('#flex-time').textContent) > 0.15)
  await page.getByRole('button', { name: 'Pause' }).click()
  const time = await page.locator('#flex-time').innerText()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#flex-time').innerText(), time)
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
  assert.match(await page.locator('#flex-peak').innerText(), /26.8 cm/)
  assert.equal(await page.locator('#flex-contact').innerText(), 'Observed')
  if (process.env.FLEX_SCREENSHOT)
    await page.screenshot({ path: process.env.FLEX_SCREENSHOT, fullPage: true })
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download measured trial' }).click()
  const report = JSON.parse(await readFile(await (await downloading).path(), 'utf8'))
  assert.equal(report.modelSha256, '49e5c4e427ef578ef53218b2939c21feca996d2a78fd01bdf5d890c94d94c122')
  assert.equal(report.trial.contactSteps, 1249)
  assert.equal(report.trial.anchorDrift, 0)
  assert.equal(report.trial.simulatedSeconds, 3)
  await page.getByLabel('Elastic modulus').selectOption('firm')
  await page.getByRole('button', { name: 'Drop ball' }).click()
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
  assert.match(await page.locator('#flex-peak').innerText(), /13.3 cm/)
  await page.getByRole('button', { name: 'Top', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Top', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  assert.equal(await page.locator('#flex-time').innerText(), '0.00 s')
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('img[src*="flex-baseline.svg"]').evaluate((img) => img.decode())
  const source = await (await fetch(url + 'media/diagrams/flex-baseline.excalidraw')).json()
  assert.equal(source.type, 'excalidraw')
  assert.ok(source.elements.some((e) => e.type === 'rectangle'))
  assert.ok(source.elements.some((e) => e.type === 'arrow'))
  assert.deepEqual(errors, [])
  console.log(
    'Actual static Next flex route, soft/firm drops, pause/reset, reference and measured export, live contact, camera, dark/mobile, and editable diagram verified.',
  )
})
