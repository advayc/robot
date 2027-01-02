import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible, assertMobile } from './g1-browser-checks.mjs'

export function checkSteps({ steps, viewport, timeout }) {
  const twice = steps === 2
  const options = { viewport, timeout, reducedMotion: 'reduce', colorScheme: 'light', checkConsole: true }
  return withOfflinePage(options, async ({ page, url, errors }) => {
    const state = (s) =>
      page.waitForFunction((s) => document.querySelector('#g1-state')?.dataset.state === s, s)
    const step = page.locator(twice ? '#g1-step-twice' : '#g1-step')
    const time = () => page.locator('#g1-time').textContent()
    const shot = async (path) => {
      if (path) await page.screenshot({ path })
    }
    await page.goto(url + '?robot=g1')
    await state('ready')
    assert.ok(await page.locator('#g1-step').isEnabled())
    if (twice) {
      assert.ok(await step.isEnabled())
      assert.match(await step.textContent(), /two steps.*scripted/i)
    } else {
      assert.match(await step.textContent(), /scripted/i)
      assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
      assert.equal(await page.locator('#g1-canvas').getAttribute('data-visual-triangles'), '393270')
    }
    await assertAccessible(page)
    await shot(twice ? process.env.G1_CHAIN_READY : process.env.G1_STEP_READY)
    await step.click()
    await state('running')
    let boundary
    if (twice) {
      await page.waitForFunction(() =>
        document.querySelector('#g1-step-info').textContent.includes('Step 2/2'),
      )
      boundary = parseFloat(await time())
      assert.ok(boundary >= 8.79 && boundary < 10)
      console.log('Actual second step began at continuous sim time', boundary)
    } else {
      await page.waitForFunction(() => parseFloat(document.querySelector('#g1-time').textContent) > 0.2)
    }
    await page.locator('#g1-pause').click()
    await state('paused')
    const pause = await time()
    await page.waitForTimeout(twice ? 250 : 300)
    assert.equal(await time(), pause)
    await page.locator('#g1-pause').click()
    await state('running')
    await page.waitForFunction((twice) => {
      const info = document.querySelector('#g1-step-info').textContent
      return twice ? info.includes('Step 2/2 · swing lift') : /swing-lift|swing lift/.test(info)
    }, twice)
    await shot(twice ? process.env.G1_CHAIN_SWING : process.env.G1_STEP_SWING)
    await state('done')
    assert.equal(await time(), twice ? '17.46 s' : '8.79 s')
    const info = await page.locator('#g1-step-info').textContent()
    if (twice) {
      assert.match(info, /Step 2\/2/)
      assert.match(info, /foot 7.2 cm/)
      assert.match(info, /clearance 1.6 cm/)
      assert.match(info, /total pelvis 8.7 cm/)
      assert.ok(await step.isDisabled())
    } else {
      assert.match(info, /foot 7.1 cm/)
      assert.match(info, /clearance 2.1 cm/)
      assert.match(info, /pelvis 3.0 cm/)
    }
    assert.equal(await page.locator('#g1-pads').textContent(), '8 / 8')
    for (const id of ['#g1-step', '#g1-stand', '#g1-crouch', '#g1-step-side'])
      assert.ok(await page.locator(id).isDisabled())
    await shot(twice ? process.env.G1_CHAIN_END : process.env.G1_STEP_END)
    async function reset() {
      await page.locator('#g1-reset').click()
      await state('ready')
      assert.ok(await step.isEnabled())
      assert.equal(await time(), '0.00 s')
    }
    await reset()
    await page.locator('#g1-step-side').selectOption('left')
    await step.click()
    await state('running')
    await reset()
    await assertMobile(page, step)
    assert.deepEqual(errors, [])
    const result = twice
      ? {
          continuousTwoSteps: true,
          boundarySimTime: boundary,
          finalSimTime: 17.46,
          actualPelvisAdvanceCm: 8.7,
          nextMirroredAttemptReset: true,
        }
      : { rightScriptedStep: true, actualPoseTime: '8.79 s', secondLeftAttemptReset: true }
    console.log(
      JSON.stringify({
        ...result,
        pause,
        recoveredPads: 8,
        resetRequired: true,
        accessibilityViolations: 0,
        mobileWidths: [390, 320],
        errors,
      }),
    )
  })
}
