// Render from the live simulation. No external assets or services are used.
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { buildBrowser } from '../scripts/build-browser.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const settings = JSON.parse(await readFile(new URL('./sequence.json', import.meta.url), 'utf8'))
const { shots, edition, fps } = settings
const board = process.argv.includes('--board')
const root = 'artifacts/film/' + edition
const width = board ? 960 : settings.width,
  height = board ? 540 : settings.height
const url = process.env.ROBOT_SERVER
if (!url) await buildBrowser()
const server = url
  ? null
  : await createServer({ server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null } })
await server?.listen()
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
const browser = await chromium.launch({ channel, headless: true, args: ['--enable-unsafe-swiftshader'] })

function encoder(file, transparent = false) {
  const config = transparent
    ? ['-f', 'image2pipe', '-vcodec', 'png']
    : ['-f', 'image2pipe', '-vcodec', 'mjpeg']
  const output = transparent
    ? ['-c:v', 'qtrle', '-pix_fmt', 'argb']
    : ['-c:v', 'libx264', '-threads', '3', '-crf', '13', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
  return spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...config,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      ...output,
      file,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
}
async function end(proc) {
  const done = once(proc, 'exit')
  proc.stdin.end()
  const [code] = await done
  if (code !== 0) throw Error('Encoder stopped (' + code + ')')
}
async function encode(proc, image) {
  if (!proc.stdin.write(image)) await once(proc.stdin, 'drain')
}
try {
  const p = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  p.on('pageerror', (e) => console.error('Page', e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 400))
  })
  await p.goto((url ?? server.resolvedUrls.local[0]) + 'film/stage.html')
  await p.waitForFunction(() => !!window.prepare)
  const frame = async (i, mode) =>
    Buffer.from(await p.evaluate(([i, mode]) => window.capture(i, mode), [i, mode]), 'base64')
  for (const shot of shots) {
    if (process.env.SHOT && !process.env.SHOT.split(',').includes(shot.robot)) continue
    const dir = root + '/' + shot.id
    await mkdir(dir, { recursive: true })
    const data = await p.evaluate(([item, fps]) => window.prepare(item, fps), [shot, fps])
    await writeFile(dir + '/rollout.json', JSON.stringify(data, null, 1) + '\n')
    console.log(
      shot.id,
      data.frameCount,
      'frames',
      data.duration.toFixed(3),
      'seconds',
      data.events.map((e) => e.action).join(' '),
    )
    if (board) {
      for (const j of [0, 1, 2, 3, 4]) {
        const i = Math.round((data.frameCount - 1) * [0, 0.29, 0.53, 0.77, 1][j])
        await writeFile(dir + '/proof-' + j + '.jpg', await frame(i, 'composite'))
      }
      continue
    }
    const film = encoder(dir + '/camera.mp4')
    const titles = encoder(dir + '/type.mov', true)
    const start = Date.now()
    try {
      for (let i = 0; i < data.frameCount; i++) {
        const image = await frame(i, 'clean')
        await encode(film, image)
        await encode(titles, await frame(i, 'titles'))
        if (i % 30 === 0)
          console.log(shot.id, i, '/', data.frameCount, Math.round((Date.now() - start) / 1000) + ' s')
      }
    } finally {
      await Promise.all([end(film), end(titles)])
    }
  }
} finally {
  await browser.close()
  await server?.close()
}
