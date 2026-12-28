import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1100, height: 760 },
  acceptDownloads: true,
  timeout: 150000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.goto(url + 'humanoid-pass')
  await page.waitForFunction(
    () => document.querySelector('#pass-status')?.dataset.state === 'ready',
    null,
    { polling: 200, timeout: 150000 },
  )
  console.log('Ready; 60 original links')
  assert.equal(await page.locator('#pass-canvas').getAttribute('data-mapped-bodies'), '60')
  assert.equal(await page.locator('#pass-canvas').getAttribute('data-visual-triangles'), '786540')
  assert.match(await page.locator('#pass-evidence').innerText(), /1\.207 m/)
  assert.match(await page.locator('#pass-stress').innerText(), /8\/12/)
  for (const active of [true, true, false]) {
    await page.getByRole('button', { name: active ? 'Run active pass' : 'Run no-swing baseline' }).click()
    if (active) {
      await page.waitForFunction(() => parseFloat(document.querySelector('#pass-time').textContent) > 0.1)
      await page.getByRole('button', { name: 'Pause', exact: true }).click()
      const t = await page.locator('#pass-time').innerText()
      await page.waitForTimeout(300)
      assert.equal(await page.locator('#pass-time').innerText(), t)
      await page.getByRole('button', { name: 'Resume', exact: true }).click()
    }
    await page.waitForFunction(
      () => document.querySelector('#pass-status')?.dataset.state === 'done',
      null,
      { polling: 200, timeout: 150000 },
    )
    const dl = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download measured run' }).click()
    const run = JSON.parse(await readFile(await (await dl).path(), 'utf8')).result
    assert.equal(run.success, active)
    assert.ok(run.recovered)
    assert.deepEqual(run.minFeet, [2, 2])
    assert.deepEqual(run.endPads, [8, 8])
    if (active) {
      assert.equal(run.crossing.step, 631)
      assert.equal(run.lastSenderStep, 673)
      assert.equal(run.firstContacts.b_right_rubber_hand_contact.step, 706)
      assert.equal(run.firstContacts.b_left_rubber_hand_contact.step, 703)
      assert.equal(run.firstContacts.net_top.step, 750)
      assert.equal(run.firstFloor.step, 1961)
      assert.ok(run.freeFlight.gravityVerified)
      assert.ok(Math.abs(run.freeFlight.accelerationMps2 + 9.81) < 0.02)
    } else assert.equal(run.crossing, null)
    console.log(active ? 'Actual active pass verified' : 'Actual no-swing negative verified')
  }
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Side', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Side', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('img[src*="humanoid-pass.svg"]').evaluate((img) => img.decode())
  const scene = await (await fetch(url + 'media/diagrams/humanoid-pass.excalidraw')).json()
  assert.equal(scene.type, 'excalidraw')
  assert.ok(scene.elements.some((e) => e.type === 'arrow'))
  assert.ok(scene.elements.some((e) => e.type === 'text'))
  assert.deepEqual(errors, [])
  console.log(
    'Actual Next route: repeated pass, no swing, export, pause/reset, full G1 poses, camera, dark/mobile, editable diagram; no external/page errors.',
  )
})
