import assert from 'node:assert/strict'
import { downloadJson, withOfflinePage } from './offline-page.mjs'
import { checkCamera, checkDarkMode, checkMobileDiagram, checkPause } from './measured-run.mjs'

const options = {
  viewport: { width: 1100, height: 760 },
  acceptDownloads: true,
  timeout: 120000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.goto(url + 'humanoid-defense')
  const standing = () =>
    page.waitForFunction(
      () => document.querySelector('#humanoid-status')?.dataset.state === 'standing',
      null,
      { polling: 200, timeout: 120000 },
    )
  await standing()
  console.log('ready; original mesh mapped')
  assert.match(await page.title(), /Humanoid volleyball defense/)
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('#humanoid-canvas').getAttribute('data-visual-triangles'), '786540')
  assert.match(await page.locator('#humanoid-evidence').innerText(), /0.212 s/)
  assert.equal(await page.getByRole('button', { name: '2 · Release practice ball' }).isDisabled(), true)
  await page.getByRole('button', { name: '1 · Ready stance' }).click()
  await checkPause(page, '#humanoid-time', 0.1)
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
  const run = await downloadJson(page, page.getByRole('button', { name: 'Download measured run' }))
  assert.equal(run.phases[2].firstHandContact.geom, 'a_left_rubber_hand_contact')
  assert.equal(run.phases[2].firstHandContact.step, 106)
  assert.ok(run.phases[2].contactGeometries.includes('floor'))
  assert.ok(run.phases[3].end.heights.every((h) => Math.abs(h - 0.792) < 0.015))
  await checkCamera(page, 'Side')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await standing()
  assert.equal(await page.locator('#humanoid-time').innerText(), '0.00 s')
  await checkDarkMode(page)
  await checkMobileDiagram(page, url, 'humanoid-defense')
  assert.deepEqual(errors, [])
  console.log(
    'Actual static paired G1 route: 60 mapped links/786540 official triangles, guarded motion, released ball hand/floor contact step 106, upright recovery, export, reset, camera, dark/mobile and editable diagram verified.',
  )
})
