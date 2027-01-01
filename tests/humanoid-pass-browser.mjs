import assert from 'node:assert/strict'
import { checkCamera, checkDarkMode, withPassPage } from './measured-run.mjs'

await withPassPage('humanoid-pass', async ({ page, play }) => {
  console.log('Ready; 60 original links')
  assert.equal(await page.locator('#pass-canvas').getAttribute('data-visual-triangles'), '786540')
  assert.match(await page.locator('#pass-evidence').innerText(), /1\.207 m/)
  assert.match(await page.locator('#pass-stress').innerText(), /8\/12/)
  for (const active of [true, true, false]) {
    const run = await play(active ? 'Run active pass' : 'Run no-swing baseline', { pause: active })
    assert.equal(run.success, active)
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
  await checkCamera(page, 'Side')
  await checkDarkMode(page)
})
console.log(
  'Actual Next route: repeated pass, no swing, export, pause/reset, full G1 poses, camera, dark/mobile, editable diagram; no external/page errors.',
)
