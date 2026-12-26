// Native-60 temporal samples of an actual exported-policy rollout in the same
// browser MuJoCo/Three.js simulator, using the repository's studio capture pattern.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { buildBrowser } from '../scripts/build-browser.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const manifest = JSON.parse(await readFile('film/phase-sequence.json', 'utf8'))
const shot = manifest.shots.find((s) => s.id === 'learned-quadruped')
assert.ok(shot)
const root = 'artifacts/film/phase-demos'
await mkdir(root, { recursive: true })
const fps = 60
const board = process.argv.includes('--board')
await buildBrowser()
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
})
await server.listen()
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || undefined,
  executablePath: process.env.CHROME_EXECUTABLE || undefined,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  })
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === new URL(url).origin || ['data:', 'blob:'].includes(u.protocol))
      return route.continue()
    errors.push(u.href)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`)
  })
  await page.goto(url + 'film/phase-stage.html', { timeout: 90000 })
  await page.waitForFunction(() => !!window.preparePhaseMotion, null, { timeout: 90000 })
  const rollout = await page.evaluate((fps) => window.preparePhaseMotion(fps), fps)
  assert.deepEqual(errors, [])
  console.log(
    'Verified learned rollout',
    JSON.stringify({
      executed: rollout.executed,
      backend: rollout.backend,
      duration: rollout.duration,
      frames: rollout.frameCount,
      finalPose: rollout.finalPose,
    }),
  )
  await writeFile(`${root}/${shot.id}-rollout.json`, JSON.stringify(rollout, null, 2) + '\n')
  if (board) {
    for (const [index, fraction] of [0, 0.26, 0.5, 0.78, 1].entries()) {
      const frame = await page.evaluate(
        (i) => window.capturePhaseMotion(i),
        Math.round((rollout.frameCount - 1) * fraction),
      )
      await writeFile(`${root}/${shot.id}-board-${index}.jpg`, Buffer.from(frame.jpeg, 'base64'))
    }
  } else {
    const output = `${root}/${shot.id}.mp4`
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
    let last = ''
    try {
      for (let i = 0; i < rollout.frameCount; i++) {
        const { jpeg, ...frame } = await page.evaluate((i) => window.capturePhaseMotion(i), i)
        const jpg = Buffer.from(jpeg, 'base64'),
          hash = createHash('sha256').update(jpg).digest('hex')
        samples.push({
          frame: i,
          virtualMilliseconds: Math.round((i * 1000) / fps),
          identicalToPrevious: hash === last,
          ...frame,
        })
        last = hash
        if (!ffmpeg.stdin.write(jpg)) await once(ffmpeg.stdin, 'drain')
        if (i % 60 === 0)
          console.log(
            shot.id,
            i,
            '/',
            rollout.frameCount,
            Math.round((Date.now() - start) / 1000) + 's real',
          )
      }
    } finally {
      ffmpeg.stdin.end()
      assert.equal((await encoder)[0], 0)
    }
    assert.deepEqual(errors, [])
    assert.equal(samples.at(-1).step, rollout.recordedPhysicsSteps)
    const proof = {
      shot,
      output,
      fps,
      frames: samples.length,
      independentlyCaptured: true,
      recordingMode: 'deterministic-browser-rollout-replay',
      changedFrameCount: samples.filter((s) => !s.identicalToPrevious).length,
      samples,
      rollout,
      final: { state: 'done', simTime: rollout.duration, ...rollout.finalPose },
      errors,
    }
    await writeFile(output.replace(/\.mp4$/, '.json'), JSON.stringify(proof, null, 2) + '\n')
  }
} finally {
  await browser.close()
  await server.close()
}
