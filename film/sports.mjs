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
if (!shots) throw Error('Choose basketball or badminton')
const full = process.argv.includes('--record')
const folder = process.env.FILM_DIR ?? 'artifacts/motion/v02'
mkdirSync(folder, { recursive: true })
const rate = 60
const width = full ? 2560 : 960
const output = folder + '/' + sport
const loadText = (p) => read('public/arena/side-on-badminton/' + p, 'utf8')
let sim, meta
if (sport === 'badminton') {
  const e = await load()
  const m = e.MjModel.from_xml_string(loadText('g1-side-on-badminton.xml'))
  const lab = createSideOnPhysics(
    e,
    m,
    new e.MjData(m),
    JSON.parse(loadText('g1-side-on-badminton.json')),
  )
  meta = lab.renderMeta()
  lab.close()
  sim = createRally(e, loadText('rally.xml'))
}
function* frames(shot) {
  const speed = shot.rate ?? 1
  if (!sim) {
    const n = Math.round((rate * (shot.to - shot.from)) / speed)
    for (let j = 0; j < n; j++)
      yield { time: shot.from + (j * speed) / rate, u: j / (n - 1), first: j === 0 }
    return
  }
  const snapshot = sim.snapshot(meta)
  let first = true
  const gen = sim.run(
    { drill: 'rally', seed: shot.seed ?? 1, server: 0, serviceRight: true },
    rate / speed,
  )
  for (let next = gen.next(); ; next = gen.next()) {
    const t = sim.d.time
    if (next.done || t > shot.to) {
      console.log(
        shot.id,
        t.toFixed(3),
        next.value.contacts
          .map((c) => c.time.toFixed(2) + ' ' + (c.airborne ? 'air ' : '') + c.stroke)
          .join(', '),
        next.value.reason,
      )
      break
    }
    if (t < shot.from) continue
    const frame = JSON.parse(
      JSON.stringify(snapshot(), (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)),
    )
    yield { time: t, u: (t - shot.from) / (shot.to - shot.from), frame, first }
    first = false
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
    args: ['--disable-background-timer-throttling'],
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
  const spec = await page.evaluate((m) => window.setup(m), meta)
  console.log('Renderer', spec)
  if (spec[0] !== width || spec[1] !== (width * 9) / 16) throw Error('Unexpected capture size')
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
  const timeline = []
  let index = 0
  for (const shot of shots) {
    const start = index
    await page.evaluate((s) => window.cut(s), shot)
    const stride =
      shot.id === 'singles'
        ? 32
        : Math.max(1, Math.ceil(Math.round((60 * (shot.to - shot.from)) / (shot.rate ?? 1)) / 7))
    for (const sample of frames(shot)) {
      const j = index++ - start
      if (!full && j % stride !== 0) continue
      const data = Buffer.from(await page.evaluate((props) => window.take(props), sample), 'base64')
      if (!video)
        write(
          output +
            '-' +
            String(start).padStart(4, '0') +
            '-' +
            shot.id +
            '-' +
            String(j).padStart(4, '0') +
            '.jpg',
          data,
        )
      else if (!video.stdin.write(data)) await once(video.stdin, 'drain')
    }
    timeline.push({ ...shot, start, frames: index - start })
    console.log(shot.id, start, index)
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
  sim?.close()
}
