import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible, assertMobile } from './g1-browser-checks.mjs'

const options = {
  viewport: { width: 1000, height: 720 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
  checkConsole: true,
  timeout: 260000,
}

await withOfflinePage(options, async ({ page, url, errors }) => {
  const state = (s) =>
    page.waitForFunction((s) => document.querySelector('#g1-state')?.dataset.state === s, s)
  await page.goto(url + '?robot=g1')
  await state('ready')
  assert.ok(await page.locator('#g1-step').isEnabled())
  assert.ok(await page.locator('#g1-step-twice').isEnabled())
  assert.match(await page.locator('#g1-step-twice').textContent(), /two steps.*scripted/i)
  await assertAccessible(page)
  if (process.env.G1_CHAIN_READY) await page.screenshot({ path: process.env.G1_CHAIN_READY })
  await page.locator('#g1-step-twice').click()
  await state('running')
  await page.waitForFunction(() =>
    document.querySelector('#g1-step-info').textContent.includes('Step 2/2'),
  )
  const boundary = parseFloat(await page.locator('#g1-time').textContent())
  assert.ok(boundary >= 8.79 && boundary < 10)
  console.log('Actual second step began at continuous sim time', boundary)
  await page.locator('#g1-pause').click()
  await state('paused')
  const pause = await page.locator('#g1-time').textContent()
  await page.waitForTimeout(250)
  assert.equal(await page.locator('#g1-time').textContent(), pause)
  await page.locator('#g1-pause').click()
  await state('running')
  await page.waitForFunction(() =>
    document.querySelector('#g1-step-info').textContent.includes('Step 2/2 · swing lift'),
  )
  if (process.env.G1_CHAIN_SWING) await page.screenshot({ path: process.env.G1_CHAIN_SWING })
  await state('done')
  assert.equal(await page.locator('#g1-time').textContent(), '17.46 s')
  assert.match(await page.locator('#g1-step-info').textContent(), /Step 2\/2/)
  assert.match(await page.locator('#g1-step-info').textContent(), /foot 7.2 cm/)
  assert.match(await page.locator('#g1-step-info').textContent(), /clearance 1.6 cm/)
  assert.match(await page.locator('#g1-step-info').textContent(), /total pelvis 8.7 cm/)
  assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
  for (const id of ['#g1-step', '#g1-step-twice', '#g1-stand', '#g1-crouch', '#g1-step-side'])
    assert.ok(await page.locator(id).isDisabled())
  if (process.env.G1_CHAIN_END) await page.screenshot({ path: process.env.G1_CHAIN_END })
  await page.locator('#g1-reset').click()
  await state('ready')
  assert.ok(await page.locator('#g1-step-twice').isEnabled())
  assert.equal(await page.locator('#g1-time').textContent(), '0.00 s')
  await page.locator('#g1-step-side').selectOption('left')
  await page.locator('#g1-step-twice').click()
  await state('running')
  await page.locator('#g1-reset').click()
  await state('ready')
  assert.equal(await page.locator('#g1-time').textContent(), '0.00 s')
  await assertMobile(page, page.locator('#g1-step-twice'))
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      continuousTwoSteps: true,
      boundarySimTime: boundary,
      finalSimTime: 17.46,
      pause,
      recoveredPads: 8,
      actualPelvisAdvanceCm: 8.7,
      resetRequired: true,
      nextMirroredAttemptReset: true,
      accessibilityViolations: 0,
      mobileWidths: [390, 320],
      errors,
    }),
  )
})
