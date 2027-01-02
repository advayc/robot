import assert from 'node:assert/strict'
import { downloadJson, withOfflinePage } from './offline-page.mjs'
import { checkCamera, checkDarkMode, checkMobileDiagram, checkPause } from './measured-run.mjs'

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
  await checkPause(page, '#flex-time', 0.15)
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
  assert.match(await page.locator('#flex-peak').innerText(), /26.8 cm/)
  assert.equal(await page.locator('#flex-contact').innerText(), 'Observed')
  if (process.env.FLEX_SCREENSHOT)
    await page.screenshot({ path: process.env.FLEX_SCREENSHOT, fullPage: true })
  const report = await downloadJson(page, page.getByRole('button', { name: 'Download measured trial' }))
  assert.equal(report.modelSha256, '49e5c4e427ef578ef53218b2939c21feca996d2a78fd01bdf5d890c94d94c122')
  assert.equal(report.trial.contactSteps, 1249)
  assert.equal(report.trial.anchorDrift, 0)
  assert.equal(report.trial.simulatedSeconds, 3)
  await page.getByLabel('Elastic modulus').selectOption('firm')
  await page.getByRole('button', { name: 'Drop ball' }).click()
  await page.waitForFunction(() => document.querySelector('#flex-status')?.dataset.state === 'done')
  assert.match(await page.locator('#flex-peak').innerText(), /13.3 cm/)
  await checkCamera(page, 'Top')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  assert.equal(await page.locator('#flex-time').innerText(), '0.00 s')
  await checkDarkMode(page)
  await checkMobileDiagram(page, url, 'flex-baseline', ['rectangle', 'arrow'])
  assert.deepEqual(errors, [])
  console.log(
    'Actual static Next flex route, soft/firm drops, pause/reset, reference and measured export, live contact, camera, dark/mobile, and editable diagram verified.',
  )
})
