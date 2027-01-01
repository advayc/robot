import assert from 'node:assert/strict'
import { withOfflinePage } from './offline-page.mjs'
import { assertAccessible } from './g1-browser-checks.mjs'

export async function crouchAndPause(page, robot, state, pauseMs) {
  const clock = '#' + robot + '-time'
  const time = async () => parseFloat(await page.locator(clock).textContent())
  const pause = page.locator('#' + robot + '-pause')
  await page.locator('#' + robot + '-crouch').click()
  await state('running')
  await page.waitForFunction((id) => parseFloat(document.querySelector(id).textContent) > 0.2, clock)
  await pause.click()
  await state('paused')
  const pausedAt = await time()
  await page.waitForTimeout(pauseMs)
  assert.equal(await time(), pausedAt)
  await pause.click()
  await state('done')
  return pausedAt
}

function assertG1Pose({ height, feet, pads }, target, tolerance) {
  assert.ok(Math.abs(height - target) < tolerance)
  assert.equal(feet, 2)
  assert.equal(pads, 8)
}

export async function checkWorkbench({ robot, bodies, triangles, joints, timeout }) {
  const g1 = robot === 'g1'
  const options = {
    viewport: { width: 1320, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
    checkConsole: g1,
    timeout,
  }
  await withOfflinePage(options, async ({ page, url, origin, errors }) => {
    const control = (name) => page.locator('#' + robot + '-' + name)
    const metric = async (name) => parseFloat(await control(name).textContent())
    const sample = async () => ({
      height: await metric('height'),
      tilt: await metric('tilt'),
      feet: await metric('feet'),
      ...(g1 && { pads: await metric('pads') }),
      time: await metric('time'),
    })
    const state = (value, id = g1 ? '#g1-state' : '#model-state') =>
      page.waitForFunction(
        ([id, value]) => document.querySelector(id)?.dataset.state === value,
        [id, value],
      )
    const select = page.locator('#select-' + robot)
    async function choose() {
      if (await select.isVisible()) await select.click()
      else {
        await page.locator('#nav-research').click()
        await page.waitForURL(origin + '/research')
        await page.locator('a[href="/?robot=' + robot + '"]').click()
      }
      await state('ready')
      assert.equal(await select.getAttribute('aria-pressed'), 'true')
      assert.equal(await control('canvas').getAttribute('data-mapped-bodies'), String(bodies))
      assert.equal(await control('canvas').getAttribute('data-visual-triangles'), String(triangles))
      assert.equal(await control('joints tr').count(), joints)
      assert.ok(await control('rail').isVisible())
      assert.ok(!(await page.locator('#viewer').isVisible()))
      assert.ok(!(await page.locator(g1 ? '#go2-stage' : '#rail').isVisible()))
      assert.ok(await page.locator('#train').isDisabled())
      if (!g1)
        assert.match(
          await control('rail').innerText(),
          /language (and learned\s+locomotion are not enabled|commands and learned locomotion are not available)/i,
        )
      assert.equal(new URL(page.url()).searchParams.get('robot'), robot)
    }

    await page.goto(url)
    await state('ready', '#status')
    assert.equal(await page.locator('#go2-stage, #go2-rail, #g1-stage, #g1-rail').count(), 0)
    await choose()
    assert.equal(await page.locator(g1 ? '#go2-stage, #go2-rail' : '#g1-stage, #g1-rail').count(), 0)
    const initial = await sample()
    if (g1) {
      assertG1Pose(initial, 0.792, 0.002)
      if (process.env.G1_SCREENSHOT) await page.screenshot({ path: process.env.G1_SCREENSHOT })
    } else {
      assert.ok(initial.height > 0.25 && initial.height < 0.27)
      assert.equal(initial.feet, 4)
      if (process.env.GO2_SCREENSHOT) {
        const png = await page.screenshot({ path: process.env.GO2_SCREENSHOT })
        assert.ok(png.byteLength > 35000)
      }
    }
    await assertAccessible(page)
    async function checkTheme(path) {
      await page.locator('#theme').click()
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
      if (path) await page.screenshot({ path })
      await page.locator('#theme').click()
    }
    if (g1) await checkTheme(process.env.G1_DARK_SCREENSHOT)
    await control('grid').click()
    assert.equal(await control('grid').getAttribute('aria-pressed'), 'false')
    await control('grid').click()
    await control('camera').click()
    if (!g1) await checkTheme(process.env.GO2_DARK_SCREENSHOT)
    else console.log('G1 model, themes, accessibility and camera verified')

    const pausedAt = await crouchAndPause(page, robot, state, g1 ? 300 : 250)
    const crouch = await sample()
    if (g1) {
      assertG1Pose(crouch, 0.76, 0.003)
      assert.equal(crouch.time, 3)
      console.log('Squat', crouch)
    } else {
      assert.equal(crouch.time, 2)
      assert.equal(crouch.feet, 4)
      assert.ok(crouch.height < initial.height - 0.06 && crouch.height > 0.14)
    }
    await control('stand').click()
    await state('done')
    const stand = await sample()
    if (g1) {
      assertG1Pose(stand, 0.792, 0.002)
      assert.equal(stand.time, 6)
      console.log('Return', stand)
    } else {
      assert.equal(stand.time, 4)
      assert.equal(stand.feet, 4)
      assert.ok(Math.abs(stand.height - initial.height) < 0.015)
    }

    await control('crouch').click()
    await state('running')
    if (g1) {
      await page.locator('#select-go2').click()
      await state('ready', '#model-state')
      assert.equal(await page.locator('#go2-canvas').getAttribute('data-visual-triangles'), '398432')
      assert.ok(await page.locator('#go2-stage').isVisible())
      assert.ok(!(await page.locator('#g1-stage').isVisible()))
      await choose()
      assert.equal((await sample()).time, 0)
    }
    // Leaving the pose lab clears its URL before the simulator selects the new robot.
    await Promise.all([
      page.waitForURL((url) => url.searchParams.get('robot') === null),
      page.locator('[data-robot=quad]').click(),
    ])
    await state('ready', '#status')
    assert.equal(await page.locator('[data-robot=quad]').getAttribute('aria-pressed'), 'true')
    assert.ok(await page.locator('#viewer').isVisible())
    assert.ok(!(await control('stage').isVisible()))
    assert.equal(new URL(page.url()).searchParams.get('robot'), 'quad')
    assert.ok(await page.locator('#prompt').isVisible())
    assert.ok(await page.locator('#train').isEnabled())
    await page.locator('#prompt').fill('stand')
    await page.locator('#run').click()
    await state('done', '#status')
    await choose()
    assert.equal((await sample()).time, 0)

    const mobileWidths = [390, 320]
    const mobileShot = g1 ? process.env.G1_MOBILE_SCREENSHOT : process.env.GO2_MOBILE_SCREENSHOT
    for (const width of mobileWidths) {
      await page.setViewportSize({ width, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.ok(await control('canvas').isVisible())
      assert.ok(await control('crouch').isEnabled())
      if (width === 390 && mobileShot) await page.screenshot({ path: mobileShot, fullPage: true })
    }
    if (g1) {
      await page.goto(url + '?robot=g1')
      await state('ready')
    } else {
      // A dropped lazy import must leave the language robot usable. Retry via a
      // fresh navigation because the browser can cache a failed module request.
      await page.route('**/runtime/chunks/workbench-*.js', (route) => route.abort(), { times: 1 })
      await page.goto(url + '?robot=go2')
      const retry = page.locator('#problem a')
      await retry.waitFor()
      assert.ok(await page.locator('#viewer').isVisible())
      assert.ok(await page.locator('#train').isEnabled())
      assert.ok(await page.locator('[data-robot=quad]').isEnabled())
      await page.route('**/embodiments/go2.glb', (route) => route.abort(), { times: 1 })
      await retry.click()
      await state('error')
      assert.ok(await page.locator('#go2-error').isVisible())
      assert.ok(await page.locator('#go2-stand').isDisabled())
      await page.locator('#select-go2').click()
      await state('ready')
      assert.equal(await page.locator('#go2-stage').count(), 1)
      assert.ok(await page.locator('#go2-error').isHidden())
    }
    assert.equal(await select.getAttribute('aria-pressed'), 'true')
    assert.ok(await control('stage').isVisible())
    assert.deepEqual(errors, [])
    const summary = g1
      ? {
          initial,
          squat: crouch,
          stand,
          pause: pausedAt,
          renderedBodies: bodies,
          visualTriangles: triangles,
          positionServos: joints,
          actualGo2Switch: true,
          languageRobotSwitch: true,
          returnToFreshG1: true,
        }
      : {
          completeOfficialTriangles: triangles,
          renderedBodies: bodies,
          actuators: joints,
          initial,
          crouch,
          stand,
          pausedAt,
          switchedMidPoseAndRanLanguage: true,
          returnedFreshGo2: true,
        }
    console.log(
      JSON.stringify(
        { ...summary, mobileWidths, directEntry: true, accessibilityViolations: 0, errors },
        null,
        2,
      ),
    )
  })
}
