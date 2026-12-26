/** Record the production workbench, including the actual worker and WebGL surface.
 * The browser's test clock advances once per video frame, independent of CPU load.
 * No joint, policy output, object position, application status or camera is injected.
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile, rename } from 'node:fs/promises'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
import captureLab from './demo.mjs'

const proof = process.argv.includes('--proof')
const board = process.argv.includes('--board')
const launch = process.argv.includes('--launch')
const fps = board ? 6 : 30
const dir = 'artifacts/workbench'
const name = launch ? 'launch' : proof ? 'proof' : board ? 'board' : 'robot-demo'
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
if (!existsSync('dist/index.html')) throw Error('Build with npm run build before recording.')
await mkdir(dir, { recursive: true })
await mkdir('media', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel, args: ['--enable-unsafe-swiftshader'] })
const events = []
const errors = []
const output = dir + '/' + name + '.mp4'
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
    '15',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-metadata',
    'title=Robot — Teaching a cue, walking and two-arm sorting',
    output,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
)
const encoder = once(ffmpeg, 'close')
let frame = 0
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: board ? 1 : 1.5,
    colorScheme: launch ? 'dark' : 'light',
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  await page.context().route('**/*', (route) => {
    const requested = new URL(route.request().url())
    if (requested.origin === new URL(url).origin || ['data:', 'blob:'].includes(requested.protocol))
      return route.continue()
    errors.push(requested.href)
    return route.abort()
  })
  const epoch = new Date('2025-01-01T00:00:00Z')
  await page.clock.install({ time: epoch })
  await page.clock.pauseAt(new Date(epoch.getTime() + 30000))
  await page.goto(url, { timeout: 90000 })
  await page.waitForFunction(
    () => document.querySelector('#status').dataset.state === 'ready',
    undefined,
    { polling: 100, timeout: 90000 },
  )
  await page.evaluate(() => document.fonts.ready)
  await page.clock.runFor(200)
  await page.addScriptTag({ content: 'window.captureLab = ' + captureLab.toString() })
  const start = Date.now()
  const takes = launch
    ? ['launch-arms', 'launch-spot', 'launch-biped']
    : proof
      ? ['proof']
      : ['teach', 'walk', 'arms']
  for (const take of takes) {
    const first = frame
    console.log('Recording', take)
    await page.evaluate((take) => {
      window.takeComplete = null
      window.takeError = null
      window.captureLab(take).then(
        (events) => {
          window.takeComplete = events
        },
        (error) => {
          window.takeError = error.message
        },
      )
    }, take)
    let done = false
    const samples = []
    for (let i = 0; i < 65 * fps; i++) {
      await page.clock.runFor(Math.round((1000 * (i + 1)) / fps) - Math.round((1000 * i) / fps))
      const data = await page.evaluate(() => ({
        done: window.takeComplete,
        error: window.takeError,
        loading: !document.querySelector('#loading').hidden,
        state: document.querySelector('#status').dataset.state,
        body: document.querySelector('#name').textContent,
        activity: document.querySelector('#activity').textContent,
        seconds: parseFloat(document.querySelector('#time').textContent),
      }))
      assert.deepEqual(errors, [])
      if (data.error) throw Error(data.error)
      if (data.loading) {
        await page.waitForFunction(() => document.querySelector('#loading').hidden, undefined, {
          polling: 60,
          timeout: 60000,
        })
      }
      const { done: log, error, ...sample } = data
      samples.push({ frame, ...sample })
      const jpg = await page.screenshot({ type: 'jpeg', quality: 96, caret: 'hide', timeout: 30000 })
      if (!ffmpeg.stdin.write(jpg)) await once(ffmpeg.stdin, 'drain')
      if (frame % (fps * 2) === 0)
        console.log(
          frame,
          sample.body,
          sample.seconds,
          sample.activity,
          Math.round((Date.now() - start) / 1000) + ' s',
        )
      frame++
      if (log) {
        assert.equal(data.state, 'done')
        done = true
        events.push({ take, first, last: frame - 1, log })
        await writeFile(dir + '/' + name + '-' + take + '.json', JSON.stringify(samples, null, 1) + '\n')
        console.log(take, frame - first, log.at(-2).action)
        break
      }
    }
    assert.ok(done, take + ' timed out')
  }
  await writeFile(dir + '/' + name + '.json', JSON.stringify({ fps, frame, events }, null, 2) + '\n')
  ffmpeg.stdin.end()
  assert.equal((await encoder)[0], 0)
  if (!launch && !proof && !board) await rename(output, 'media/robot-demo.mp4')
  console.log('Recorded', frame, 'frames at', fps, 'fps')
} finally {
  if (!ffmpeg.stdin.writableEnded) ffmpeg.stdin.end()
  await browser.close()
  server.httpServer.closeAllConnections()
  await new Promise((r) => server.httpServer.close(r))
}
