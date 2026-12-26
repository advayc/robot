import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import { preview } from '../scripts/preview.mjs'
const server = await preview(),
  url = server.resolvedUrls.local[0],
  origin = new URL(url).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1050, height: 850 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return r.continue()
    errors.push(u.href)
    return r.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(180000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const state = async (s) => {
    await page.waitForFunction(
      (s) => [s, 'error'].includes(document.querySelector('#learned-status')?.dataset.state),
      s,
    )
    assert.notEqual(
      await page.locator('#learned-status').getAttribute('data-state'),
      'error',
      await page.locator('#learned-error').textContent(),
    )
  }
  const time = async () => parseFloat(await page.locator('#learned-time').textContent())
  const distance = async () => parseFloat(await page.locator('#learned-distance').textContent())
  const reach = (t) =>
    page.waitForFunction((t) => parseFloat(document.querySelector('#learned-time').textContent) >= t, t)
  const feedback = () => page.locator('#learned-language-feedback').textContent()
  const sensor = () => page.locator('#learned-scene-reading').textContent()
  const submit = async (text) => {
    await page.locator('#learned-language-input').fill(text)
    await page.locator('#learned-language-run').click()
  }
  await page.goto(url + 'g1-locomotion')
  await state('ready')
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-visual-triangles'), '393270')
  assert.equal(await page.locator('#learned-canvas').getAttribute('data-mapped-bodies'), '30')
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
  if (process.env.G1_LANGUAGE_READY)
    await page.locator('.learned-language').screenshot({ path: process.env.G1_LANGUAGE_READY })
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
  if (process.env.G1_LANGUAGE_GOAL)
    await page.locator('.learned-stage').screenshot({ path: process.env.G1_LANGUAGE_GOAL })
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
  if (process.env.G1_LANGUAGE_LOST)
    await page.locator('.learned-stage').screenshot({ path: process.env.G1_LANGUAGE_LOST })
  await page.locator('#learned-reset').click()
  await state('ready')
  const axe = (await new AxeBuilder({ page }).analyze()).violations
  assert.deepEqual(
    axe.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await page.locator('#learned-language-run').isVisible())
  }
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
} finally {
  await browser.close()
  await server.close()
}
