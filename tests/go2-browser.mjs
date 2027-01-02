// Real built Go2 embodiment page with compressed licensed meshes, MuJoCo WASM
// physics, and visible user controls. No network is allowed outside localhost.
import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible } from './g1-browser-checks.mjs'
import { crouchAndPause } from './workbench.mjs'

const options = { viewport: { width: 1320, height: 900 }, reducedMotion: 'reduce', timeout: 90000 }
await withOfflinePage(options, async ({ page, url, errors }) => {
  const state = (expected) =>
    page.waitForFunction((s) => document.querySelector('#model-state').dataset.state === s, expected)
  const number = async (selector) => parseFloat(await page.locator(selector).textContent())
  const sample = async () => ({
    height: await number('#go2-height'),
    tiltDegrees: await number('#go2-tilt'),
    feet: await number('#go2-feet'),
    simTime: await number('#go2-time'),
  })
  await page.goto(new URL('embodiments.html', url).href)
  await page.waitForFunction(() => document.querySelector('#model-state').dataset.state !== 'loading')
  assert.equal(
    await page.locator('#model-state').getAttribute('data-state'),
    'ready',
    await page.locator('#go2-error').textContent(),
  )
  assert.equal(await page.locator('#go2-canvas').getAttribute('data-mapped-bodies'), '13')
  assert.equal(await page.locator('#go2-joints tr').count(), 12)
  const initial = await sample()
  assert.equal(initial.feet, 4)
  assert.ok(initial.height > 0.25 && initial.height < 0.27)
  // A screenshot of the actual visible renderer, not a synthetic illustration.
  if (process.env.GO2_SCREENSHOT) {
    const png = await page.screenshot({ path: process.env.GO2_SCREENSHOT })
    assert.ok(png.byteLength > 25000)
  }
  console.log('Rendered all 13 model bodies; auditing accessibility')
  await assertAccessible(page)
  console.log('Accessibility passed; crouch and pause')
  await crouchAndPause(page, 'go2', state, 350)
  const crouched = await sample()
  console.log('Crouch:', JSON.stringify(crouched))
  assert.equal(crouched.feet, 4)
  assert.ok(crouched.height < initial.height - 0.06 && crouched.height > 0.14)
  assert.ok(crouched.tiltDegrees < 6)
  assert.equal(crouched.simTime, 2)
  await page.locator('#go2-stand').click()
  await state('running')
  await state('done')
  const standing = await sample()
  console.log('Stand:', JSON.stringify(standing))
  assert.equal(standing.feet, 4)
  assert.ok(Math.abs(standing.height - initial.height) < 0.015)
  assert.equal(standing.simTime, 4)
  await page.locator('#go2-reset').click()
  await state('ready')
  assert.equal(await number('#go2-time'), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      mappedBodies: 13,
      jointRows: 12,
      initial,
      crouched,
      standing,
      mobileNoOverflow: true,
      networkErrors: 0,
    }),
  )
})
