import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import load from '@mujoco/mujoco'
import { preview } from '../scripts/preview.mjs'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { createSideOnPhysics } from '../src/arena/side-on-badminton/physics.js'

const sport = process.argv[2]
const shots = JSON.parse(read('film/plays.json', 'utf8'))[sport]
if (!Array.isArray(shots)) throw Error('Choose basketball or badminton')
const full = process.argv.includes('--record')
const folder = process.env.FILM_DIR ?? 'artifacts/motion/v06'
mkdirSync(folder, { recursive: true })
const rate = 60
const width = full ? 2560 : 960
const output = folder + '/' + sport
const loadText = (p) => read('public/arena/side-on-badminton/' + p, 'utf8')

// Count half-open cuts on the edit clock. Never let a solver's floating-point
// timestamps decide whether a cut gains or loses a frame.
let index = 0
const timeline = shots.map((shot) => {
  const speed = shot.rate ?? 1
  const length = (rate * (shot.to - shot.from)) / speed
  const frames = Math.round(length)
  if (!(frames > 0 && Math.abs(length - frames) < 1e-7 && shot.from >= 0))
    throw Error(shot.id + ' needs a whole number of video frames')
  const start = index
  index += frames
  return { ...shot, start, frames }
})

// Keep one point for every camera, including the reset pose, the regular
// 120 Hz samples and the worker's extra samples at impact and separation.
async function playPoint() {
  const e = await load()
  const m = e.MjModel.from_xml_string(loadText('g1-side-on-badminton.xml'))
  const lab = createSideOnPhysics(
    e,
    m,
    new e.MjData(m),
    JSON.parse(loadText('g1-side-on-badminton.json')),
  )
  const meta = lab.renderMeta()
  lab.close()
  const sim = createRally(e, loadText('rally.xml'))
  try {
    const options = { drill: 'rally', seed: shots[0].seed ?? 1, server: 0, serviceRight: true }
    if (shots.some((s) => (s.seed ?? options.seed) !== options.seed))
      throw Error('All replay angles must use the same rally seed')
    const snapshot = sim.snapshot(meta)
    sim.reset(options)
    const poses = [snapshot()]
    const run = sim.run(options, 120, true)
    let landing
    for (;;) {
      const { done, value } = run.next()
      const { contacts, netHit, reason } = value
      const pose = snapshot()
      pose.result = { episodes: contacts.length, netHit, landing: value.landing }
      if (value.landing) landing ??= pose.time
      poses.push(pose)
      if (done) {
        const cues = contacts.map(({ time, stroke, airborne, player }) => ({
          time,
          event: airborne ? 'air ' + stroke : stroke,
          player,
        }))
        if (landing) cues.push({ time: landing, event: 'landing ' + reason })
        console.log('Rally', options.seed, reason, 'ends at', pose.time.toFixed(4))
        return { meta, poses, cues }
      }
    }
  } finally {
    sim.close()
  }
}

const point = sport === 'badminton' ? await playPoint() : null
function* frames(shot) {
  const poses = point?.poses
  let cursor = 0
  for (let j = 0; j < shot.frames; j++) {
    const time = shot.from + (j * (shot.rate ?? 1)) / rate
    const sample = { time, u: j / Math.max(1, shot.frames - 1), first: j === 0 }
    if (poses) {
      // Interpolate on the same body and racket transforms as live playback.
      // Impact samples bracket the hit but never become extra video frames.
      const previous = cursor
      while (poses[cursor + 1]?.time <= time) cursor++
      const a = poses[cursor],
        b = poses[cursor + 1]
      if (!b) throw Error(shot.id + ' extends past the simulated point')
      sample.frame = a
      sample.end = b
      sample.mix = (time - a.time) / (b.time - a.time)
      sample.passed = j ? poses.slice(previous, cursor) : []
    }
    yield sample
  }
}
const server = await preview()
let browser, video
try {
  const script = await build({
    entryPoints: ['film/courts.mjs'],
    format: 'esm',
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    write: false,
  })
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: true,
    args: ['--enable-gpu', '--disable-background-timer-throttling'],
  })
  const page = await browser.newPage({
    viewport: { width, height: (width * 9) / 16 },
    deviceScaleFactor: 1,
  })
  page.on('pageerror', console.error)
  await page.route('**/__studio', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas>',
    }),
  )
  await page.route('**/__camera.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: script.outputFiles[0].text }),
  )
  await page.goto(server.resolvedUrls.local[0] + '__studio')
  await page.addScriptTag({ url: server.resolvedUrls.local[0] + '__camera.js', type: 'module' })
  await page.waitForFunction(() => !!window.setup)
  const spec = await page.evaluate((m) => window.setup(m), point?.meta)
  console.log('Renderer', spec)
  if (spec[0] !== width || spec[1] !== (width * 9) / 16) throw Error('Unexpected capture size')

  // Catch a changed default possession or a shorter rally before encoding.
  for (const shot of timeline) {
    const events = point ? point.cues : await page.evaluate((s) => window.scout(s), shot)
    if (point && shot.to - (shot.rate ?? 1) / rate >= point.poses.at(-1).time)
      throw Error(shot.id + ' extends past the simulated point')
    shot.cues = events
      .filter(({ time }) => time >= shot.from && time < shot.to)
      .map(({ time, ...cue }) => ({
        ...cue,
        time: +time.toFixed(6),
        frame:
          shot.start +
          Math.min(shot.frames - 1, Math.round(((time - shot.from) * rate) / (shot.rate ?? 1))),
      }))
    console.log(
      shot.id,
      shot.start,
      shot.start + shot.frames,
      shot.cues.map((c) => c.event + '@' + c.frame).join(', '),
    )
    for (const required of shot.expect ?? []) {
      if (!shot.cues.some((c) => c.event === required)) {
        const message = shot.id + ': missing ' + required + ', check the play timings'
        if (full) throw Error(message)
        console.warn(message)
      }
    }
  }
  if (full)
    video = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-framerate',
        String(rate),
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-i',
        'pipe:0',
        '-an',
        '-vf',
        'scale=1920:1080:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=lanczos+accurate_rnd,format=yuv420p',
        '-c:v',
        'libx264',
        '-crf',
        '17',
        '-preset',
        'fast',
        '-threads',
        '5',
        '-x264-params',
        'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-g',
        '120',
        '-movflags',
        '+faststart',
        '-y',
        output + '.mp4',
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] },
    )
  let previous
  for (const shot of timeline) {
    await page.evaluate((s) => window.cut(s), shot)
    const stride = Math.min(30, Math.ceil(shot.frames / 7))
    const highlights = new Set(shot.cues.map((c) => c.frame - shot.start))
    let j = -1
    for (const sample of frames(shot)) {
      j++
      if (!full && j % stride && j !== shot.frames - 1 && !highlights.has(j)) continue
      const data = Buffer.from(await page.evaluate((props) => window.take(props), sample), 'base64')
      if (!data.length || (previous && data.equals(previous)))
        throw Error('Empty or repeated frame at ' + (shot.start + j))
      previous = data
      if (!video)
        write(
          output +
            '-' +
            String(shot.start).padStart(4, '0') +
            '-' +
            shot.id +
            '-' +
            String(j).padStart(4, '0') +
            '.jpg',
          data,
        )
      else if (!video.stdin.write(data)) await once(video.stdin, 'drain')
    }
    console.log('Captured', shot.id)
  }
  if (video) {
    video.stdin.end()
    const [code] = await once(video, 'close')
    if (code) throw Error('Video encoder stopped ' + code)
  }
  write(
    output + (full ? '' : '-preview') + '.json',
    JSON.stringify({ rate, frames: index, timeline }, null, 2) + '\n',
  )
} finally {
  video?.stdin.end()
  await browser?.close()
  await server.close()
}
