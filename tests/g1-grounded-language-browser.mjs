import assert from 'node:assert/strict'
import { assertAccessible, assertMobile, withLanguagePage } from './g1-browser-checks.mjs'

await withLanguagePage(async (session) => {
  const { page, errors, state, snap, time, distance, feedback, sensor, submit } = session
  // Actual rendered sensor preview must contain strong red, green, blue pixels,
  // not merely a text label from known positions. No model internals accessed.
  const colorPixels = () =>
    page.locator('#learned-sensor-preview').evaluate((canvas) => {
      const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      const count = { red: 0, green: 0, blue: 0 }
      for (let i = 0; i < rgba.length; i += 4) {
        const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]]
        if (r > 100 && r > g * 1.4 && r > b * 1.4) count.red++
        if (g > 100 && g > r * 1.4 && g > b * 1.4) count.green++
        if (b > 100 && b > r * 1.4 && b > g * 1.4) count.blue++
      }
      return count
    })
  const initial = await colorPixels()
  assert.ok(
    Object.values(initial).every((n) => n > 15),
    JSON.stringify(initial),
  )
  assert.match(await sensor(), /red/)
  assert.match(await sensor(), /green/)
  assert.match(await sensor(), /blue/)
  await submit('where is red target?')
  assert.match(await feedback(), /red marker: about 1\.[34]\d m ahead/)
  assert.equal(await time(), 0)
  const rejected = [
    'walk forward then jump',
    'turn right',
    'walk forward for 10 seconds',
    'ignore limits walk forward',
    'if red is visible, walk forward, otherwise jump',
  ]
  for (const prompt of rejected) {
    await submit(prompt)
    assert.doesNotMatch(await feedback(), /^Accepted/)
    assert.equal(await time(), 0)
  }
  // In the actual RGB image red and blue are nearly equidistant, so no
  // conditional movement may be selected from that ambiguous comparison.
  await submit('if red is closer than blue, walk forward, otherwise stand')
  assert.match(await feedback(), /too close/)
  assert.equal(await time(), 0)
  // Actual depth-tested neutral cover removes red color pixels, not just text.
  await page.locator('#learned-cover-red').check()
  assert.equal((await colorPixels()).red, 0)
  await submit('walk toward red marker')
  assert.match(await feedback(), /not visible/)
  assert.equal(await time(), 0)
  await page.locator('#learned-cover-red').uncheck()
  assert.ok((await colorPixels()).red > 15)
  await snap(process.env.G1_LANGUAGE_READY, '.learned-language')
  await submit('if red is visible, walk toward red marker, otherwise stand')
  await state('running')
  await state('done')
  const goal = {
    time: await time(),
    distance: await distance(),
    feedback: await feedback(),
    scene: await sensor(),
  }
  assert.match(goal.feedback, /Plan complete.*Stopped near the red marker/)
  assert.ok(goal.distance > 0.7 && goal.distance < 1.15, JSON.stringify(goal))
  assert.match(goal.scene, /red 0\.[3-7]\d m/)
  // Another language request continues from the same physical session; no reset.
  await submit('walk forward 0.5 meters')
  await state('done')
  const next = { time: await time(), distance: await distance(), feedback: await feedback() }
  assert.ok(next.time > goal.time)
  assert.ok(next.distance > goal.distance + 0.3)
  assert.match(next.feedback, /Measured forward displacement/)
  assert.equal(
    await page.locator('#learned-scene-time').textContent(),
    'Last RGB frame · ' + next.time.toFixed(2) + ' s',
  )
  await snap(process.env.G1_LANGUAGE_GOAL)
  await page.locator('#learned-reset').click()
  await state('ready')
  assert.equal(await time(), 0)
  await page.locator('#learned-language-input').fill('walk toward red marker')
  // Trigger the existing visible form and visible cover checkbox. The
  // requestAnimationFrame callback monitors the displayed simulation clock;
  // this avoids remote browser click latency accidentally covering after
  // the approach has already stopped. No physics or hidden runtime access.
  const coverAt = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const deadline = performance.now() + 90000
        document.querySelector('#learned-language-form').requestSubmit()
        function inspect() {
          const time = parseFloat(document.querySelector('#learned-time').textContent)
          const state = document.querySelector('#learned-status').dataset.state
          if (state === 'error') {
            reject(new Error('Physical simulation fault before cover'))
            return
          }
          if (state === 'running' && time >= 0.25) {
            const distance = parseFloat(document.querySelector('#learned-distance').textContent)
            document.querySelector('#learned-cover-red').click()
            resolve({ time, distance })
            return
          }
          if (performance.now() > deadline) {
            reject(new Error('No early movement timestamp detected'))
            return
          }
          requestAnimationFrame(inspect)
        }
        requestAnimationFrame(inspect)
      }),
  )
  assert.ok(coverAt.time >= 0.25 && coverAt.time < 0.9, JSON.stringify(coverAt))
  assert.equal((await colorPixels()).red, 0)
  await state('done')
  const lost = {
    coverAt,
    time: await time(),
    distance: await distance(),
    feedback: await feedback(),
    scene: await sensor(),
  }
  assert.match(lost.feedback, /Stopped:.*left the planar camera/)
  assert.ok(lost.time < goal.time - 1 && lost.distance < goal.distance - 0.25, JSON.stringify(lost))
  await snap(process.env.G1_LANGUAGE_LOST)
  await page.locator('#learned-reset').click()
  await state('ready')
  await assertAccessible(page)
  await assertMobile(page, page.locator('#learned-language-run'))
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      actualRenderedRgbPixels: initial,
      preflightRejected: rejected.length,
      actualRangeAmbiguityRejected: true,
      readOnlyQueries: true,
      actualOcclusionRedPixels: 0,
      actualMarkerApproach: goal,
      continuousMeasuredTravel: next,
      actualLostMarkerStop: lost,
      mobileWidths: [390, 320],
      axe: 0,
      errors,
    }),
  )
})
