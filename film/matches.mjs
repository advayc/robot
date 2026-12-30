// node film/matches.mjs [sport ...]           -> low-res contact sheets
// node film/matches.mjs [sport ...] --smoke   -> first contact, 30 frames at 1080p60
// node film/matches.mjs [sport ...] --record  -> silent 1080p60 masters
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const all = ['table-tennis', 'volleyball', 'dodgeball', 'penalties', 'baseball']
const args = process.argv.slice(2)
const full = args.includes('--record')
const smoke = args.includes('--smoke')
const board = !full && !smoke
const requested = args.filter((a) => a !== '--record' && a !== '--smoke')
if ((full && smoke) || requested.some((a) => !all.includes(a)))
  throw Error('Choose --record or --smoke and optional sports: ' + all.join(', '))
const root = fileURLToPath(new URL('../', import.meta.url))
const folder = resolve(
  root,
  process.env.FILM_DIR ?? (full ? 'artifacts/motion/v07' : 'artifacts/motion/boards'),
)
const width = board ? 640 : 2560
const height = (width * 9) / 16
const viewport = { width, height }
const origin = 'https://film.invalid'

// Bundle in memory and serve only local, pinned assets. Use the courts'
// original full CAD meshes throughout, without asynchronous distance LOD.
// Replace only the interactive orbit controls with an offline lens.
const script = await build({
  entryPoints: [resolve(root, 'film/match-stage.mjs')],
  format: 'esm',
  platform: 'browser',
  bundle: true,
  target: 'es2022',
  write: false,
  plugins: [
    {
      name: 'studio-camera',
      setup(build) {
        build.onLoad({ filter: /[\\/]arena[\\/]match[\\/]camera\.ts$/ }, () => ({
          contents: `export class MatchCamera {
          constructor(lens) { lens.up.set(0,0,1); window.matchLens = lens }
          update() {}
        }`,
        }))
        build.onLoad({ filter: /[\\/]arena[\\/]match[\\/]detail\.ts$/ }, () => ({
          contents: 'export function courtDetail() {}',
        }))
      },
    },
  ],
})

function verify(path, count) {
  const { streams } = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', path], { encoding: 'utf8' }),
  )
  const v = streams[0]
  if (
    streams.length !== 1 ||
    v.codec_name !== 'h264' ||
    v.pix_fmt !== 'yuv420p' ||
    v.width !== 1920 ||
    v.height !== 1080 ||
    v.avg_frame_rate !== '60/1' ||
    v.r_frame_rate !== '60/1' ||
    +v.nb_frames !== count ||
    v.color_space !== 'bt709' ||
    v.color_primaries !== 'bt709' ||
    v.color_transfer !== 'bt709' ||
    v.color_range !== 'tv'
  )
    throw Error('Unexpected output format in ' + path + ' ' + JSON.stringify(streams))
}

async function capture(browser, sport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  const name = sport + (smoke ? '-smoke' : '')
  const ext = board ? '.jpg' : '.mp4'
  const output = resolve(folder, name + ext)
  const temp = resolve(folder, '.' + name + '-' + process.pid + ext)
  let error
  page.on('pageerror', (e) => {
    error = e
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  try {
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) {
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>',
          })
        if (url.pathname === '/stage.js')
          return route.fulfill({
            contentType: 'text/javascript',
            body: script.outputFiles[0].text,
          })
        if (/^\/embodiments\/g1(-hands)?\.(glb|json)$/.test(url.pathname))
          return route.fulfill({ path: root + 'public' + url.pathname })
      }
      return route.abort()
    })
    await page.goto(origin)
    await page.addScriptTag({ url: origin + '/stage.js', type: 'module' })
    const meta = await page.evaluate((s) => window.setup(s), sport)
    if (meta.size[0] !== width || meta.size[1] !== height || meta.fps !== 60)
      throw Error('Unexpected renderer configuration')
    // Include the first release and the cut to its receiving angle.
    const first = smoke ? meta.shots[1].start - 27 : 0
    const indices = board
      ? meta.board
      : Array.from({ length: smoke ? 30 : meta.frames }, (_, i) => first + i)
    console.log(
      sport,
      'seed',
      meta.seed,
      'frames',
      meta.frames,
      'samples',
      meta.samples,
      meta.shots.map((s) => s.name + ' ' + s.fov.toFixed(1) + '°').join(', '),
    )
    const start = Date.now()
    async function* frames() {
      let previous
      for (const i of indices) {
        if (error) throw error
        const data = Buffer.from(await page.evaluate((n) => window.take(n), i), 'base64')
        if (data[0] !== 255 || data[1] !== 216 || previous?.equals(data))
          throw Error('Invalid or repeated frame ' + i)
        previous = data
        yield data
        if (full && (i + 1) % 120 === 0)
          console.log(sport, i + 1, '/', indices.length, ((Date.now() - start) / 1000).toFixed(1) + 's')
      }
    }
    const options = board
      ? [
          '-vf',
          'scale=384:216:flags=lanczos,tile=5x' +
            Math.ceil(indices.length / 5) +
            ':padding=2:color=black',
          '-frames:v',
          '1',
          '-q:v',
          '2',
        ]
      : [
          '-vf',
          'sidedata=mode=delete:type=ICC_PROFILE,scale=1920:1080:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=lanczos+accurate_rnd,format=yuv420p',
          '-c:v',
          'libx264',
          '-x264-params',
          'colorprim=bt709:transfer=bt709:colormatrix=bt709',
          '-crf',
          '16',
          '-preset',
          'fast',
          '-threads',
          '5',
          '-g',
          '120',
          '-movflags',
          '+faststart',
        ]
    const encoder = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-framerate',
        '60',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-i',
        'pipe:0',
        '-an',
        ...options,
        '-y',
        temp,
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] },
    )
    const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)])
    if (code !== 0) throw Error('Encoder exited ' + code)
    if (!board) verify(temp, indices.length)
    await rename(temp, output)
    if (!smoke)
      await writeFile(
        resolve(folder, sport + (board ? '-board' : '') + '.json'),
        JSON.stringify(meta, null, 2) + '\n',
      )
    console.log(output, indices.length + ' frames', ((Date.now() - start) / 1000).toFixed(1) + 's')
  } finally {
    await page.close()
    await rm(temp, { force: true })
  }
}

await mkdir(folder, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: [
    '--disable-background-timer-throttling',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
  ],
})
try {
  for (const sport of requested.length ? new Set(requested) : all) await capture(browser, sport)
} finally {
  await browser.close()
}
