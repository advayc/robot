/** Record the real production UI at sixty independently rendered frames per second.
 * Playwright's clock advances by 16/17ms per frame; model, simulation and rendering
 * are never stubbed. Optional preflight uploads go through the real file input.
 * CHROME_EXECUTABLE may point to a compatible installed Chromium.
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
import captureActions from './phase-actions.mjs'

const config = JSON.parse(await readFile(process.argv[2] || 'film/phase-sequence.json', 'utf8'))
const board = process.argv.includes('--board')
const fps = board ? 6 : 60
const root = 'artifacts/film/phase-demos'
assert.ok(existsSync('dist/index.html'), 'Build the production app first (npm run build).')
await mkdir(root, { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({
  channel:
    process.env.CHROME_CHANNEL || (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined),
  executablePath: process.env.CHROME_EXECUTABLE || undefined,
  args: ['--enable-unsafe-swiftshader'],
})
const results = []
try {
  for (const shot of config.shots) {
    if (shot.capture === 'stage' || (process.env.SHOT && process.env.SHOT !== shot.id)) continue
    assert.match(shot.id, /^[a-z0-9-]+$/)
    const errors = []
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: board ? 1 : Number(process.env.DEMO_DPR || 1),
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    await context.route('**/*', (route) => {
      const requested = new URL(route.request().url())
      if (requested.origin === new URL(url).origin || ['data:', 'blob:'].includes(requested.protocol))
        return route.continue()
      errors.push(requested.href)
      return route.abort()
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
    await page.goto(url, { timeout: 90000 })
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, {
      timeout: 90000,
    })
    await page.evaluate(() => document.fonts.ready)
    if (process.env.DEMO_LIGHTWEIGHT === '1') {
      await page.locator('[data-panel=guide]').click()
      await page.locator('#quality').uncheck()
      await page.locator('#guide .back').click()
    }
    const cdp = await context.newCDPSession(page)
    if (shot.robot) {
      await page.locator(`[data-robot="${shot.robot}"]`).click()
      await page.waitForFunction(
        (k) =>
          document.querySelector(`[data-robot="${k}"]`)?.getAttribute('aria-pressed') === 'true' &&
          document.querySelector('#status').dataset.state === 'ready',
        shot.robot,
        { timeout: 90000 },
      )
    }
    for (const setup of shot.setup || []) {
      if (setup.op === 'click') await page.locator(setup.selector).first().click()
      else if (setup.op === 'upload')
        await page
          .locator(setup.selector)
          .setInputFiles((setup.paths || [setup.path]).map((path) => resolve(path)))
      else if (setup.op === 'waitText')
        await page.waitForFunction(
          ({ selector, text }) => document.querySelector(selector)?.textContent.includes(text),
          setup,
          { timeout: 90000 },
        )
      else if (setup.op === 'waitState')
        await page.waitForFunction(
          (state) => document.querySelector('#status').dataset.state === state,
          setup.state,
          { timeout: 90000 },
        )
      else if (setup.op === 'waitVisible')
        await page.locator(setup.selector).waitFor({ state: 'visible', timeout: 90000 })
      else if (setup.op === 'select') await page.locator(setup.selector).selectOption(setup.value)
      else if (setup.op === 'dragMarker') {
        const top = page.locator('[data-view=top]')
        assert.equal(
          await top.getAttribute('aria-pressed'),
          'true',
          'Marker setup requires the real top view',
        )
        const box = await page.locator('#scene').boundingBox()
        const scale = box.height / (2 * Math.tan((27 * Math.PI) / 360) * 4.65)
        const screen = ([x, y]) => [box.x + box.width / 2 + x * scale, box.y + box.height / 2 - y * scale]
        await page.mouse.move(...screen(setup.from))
        await page.mouse.down()
        await page.mouse.move(...screen(setup.to), { steps: 10 })
        await page.mouse.up()
      } else throw Error(`Unknown preflight: ${setup.op}`)
    }
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 200))
    const steps = shot.steps || [
      { op: 'type', selector: '#prompt', text: shot.prompt },
      { op: 'wait', ms: 200 },
      { op: 'click', selector: '#run' },
      { op: 'waitState', state: shot.expectedState || 'done' },
    ]
    await page.addScriptTag({ content: 'window.captureActions = ' + captureActions.toString() })
    await page.evaluate((steps) => {
      window.phaseFinished = null
      window.phaseError = null
      window.captureActions(steps).then(
        (log) => (window.phaseFinished = log),
        (error) => (window.phaseError = error.message),
      )
    }, steps)
    const output = `${root}/${shot.id}${board ? '-board' : ''}.mp4`
    const ffmpeg = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-f',
        'image2pipe',
        '-framerate',
        String(fps),
        '-vcodec',
        'mjpeg',
        '-i',
        'pipe:0',
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-threads',
        '3',
        '-crf',
        '16',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        output,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    )
    const encoder = once(ffmpeg, 'close')
    const samples = []
    const start = Date.now()
    let log = null
    try {
      let previousHash = ''
      for (let i = 0; i < (shot.maxSeconds || 32) * fps; i++) {
        await page.clock.runFor(Math.round((1000 * (i + 1)) / fps) - Math.round((1000 * i) / fps))
        const data = await page.evaluate(() => ({
          done: window.phaseFinished,
          error: window.phaseError,
          state: document.querySelector('#status').dataset.state,
          robot: document.querySelector('#name').textContent,
          activity: document.querySelector('#activity').textContent,
          simTime: parseFloat(document.querySelector('#time').textContent),
          x: document.querySelector('#coord-a')?.textContent,
          y: document.querySelector('#coord-b')?.textContent,
          heading: document.querySelector('#coord-c')?.textContent,
          problem: document.querySelector('#problem').textContent,
        }))
        assert.deepEqual(errors, [])
        if (data.error) throw Error(data.error)
        const { done, error, ...sample } = data
        const { data: jpeg } = await cdp.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 94,
          fromSurface: true,
          captureBeyondViewport: false,
        })
        const jpg = Buffer.from(jpeg, 'base64')
        const hash = createHash('sha256').update(jpg).digest('hex')
        samples.push({
          frame: i,
          virtualMilliseconds: Math.round((1000 * (i + 1)) / fps),
          identicalToPrevious: hash === previousHash,
          ...sample,
        })
        previousHash = hash
        if (!ffmpeg.stdin.write(jpg)) await once(ffmpeg.stdin, 'drain')
        if (i % (fps * 2) === 0)
          console.log(
            shot.id,
            i,
            sample.state,
            sample.simTime,
            `${Math.round((Date.now() - start) / 1000)}s real`,
          )
        if (done) {
          log = done
          break
        }
      }
      assert.ok(log, `${shot.id} timed out`)
      assert.equal(samples.at(-1).state, shot.expectedState || 'done', samples.at(-1).problem)
      if (shot.requireMotion !== false)
        assert.ok(
          samples.some((f) => f.simTime > 0),
          `${shot.id} did not advance the simulation`,
        )
      if (shot.expectedPosition) {
        const { x, y, tolerance } = shot.expectedPosition
        const final = samples.at(-1)
        assert.ok(
          Math.hypot(parseFloat(final.x) - x, parseFloat(final.y) - y) <= tolerance,
          `${shot.id} target missed: ${final.x}, ${final.y}`,
        )
      }
      if (shot.expectedHeading)
        assert.ok(
          Math.abs(parseFloat(samples.at(-1).heading) - shot.expectedHeading.degrees) <=
            shot.expectedHeading.tolerance,
          `${shot.id} heading missed`,
        )
      if (shot.requiredActivity)
        assert.ok(
          samples.some((f) => f.activity.includes(shot.requiredActivity)),
          `${shot.id} imported control was not visibly active`,
        )
      if (shot.expectedActivity)
        assert.ok(
          samples.at(-1).activity.includes(shot.expectedActivity),
          `${shot.id} did not show expected activity`,
        )
    } finally {
      ffmpeg.stdin.end()
      assert.equal((await encoder)[0], 0)
      await context.close()
    }
    const proof = {
      shot,
      output,
      fps,
      frames: samples.length,
      detailEnabled: process.env.DEMO_LIGHTWEIGHT !== '1',
      independentlyCaptured: true,
      changedFrameCount: samples.filter((f) => !f.identicalToPrevious).length,
      samples,
      log,
      final: samples.at(-1),
      errors,
    }
    await writeFile(output.replace(/\.mp4$/, '.json'), JSON.stringify(proof, null, 2) + '\n')
    results.push({ id: shot.id, output, frames: samples.length, final: proof.final })
    console.log('Verified capture', JSON.stringify(results.at(-1)))
  }
} finally {
  await browser.close()
  server.httpServer.closeAllConnections()
  await new Promise((r) => server.httpServer.close(r))
}
console.log(JSON.stringify({ fps, results }, null, 2))
