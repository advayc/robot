import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { preview } from '../scripts/preview.mjs'
import { mkdir, readFile } from 'node:fs/promises'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
const b = await chromium.launch({ channel, args: ['--enable-unsafe-swiftshader'] })
try {
  const p = await b.newPage({
    viewport: { width: 1180, height: 760 },
    reducedMotion: 'reduce',
    acceptDownloads: true,
  })
  p.on('pageerror', (e) => console.error(e.message))
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForFunction(() => document.querySelector('#status').innerText === 'Ready')
  await p.selectOption('#speed', '4')
  await mkdir('artifacts/teach', { recursive: true })
  for (const [kind, cmd] of [
    ['biped', 'walk to blue'],
    ['quad', 'go to red then face green'],
    ['spot', 'face yellow then go to red'],
    ['arms', 'sort all cubes'],
  ]) {
    await p.click('[data-robot="' + kind + '"]')
    await p.waitForFunction(() => document.querySelector('#status').innerText === 'Ready')
    await p.fill('#prompt', cmd)
    await p.click('#run')
    await p.waitForFunction(
      () =>
        document.querySelector('#status').innerText === 'Complete' ||
        !document.querySelector('#problem').hidden,
      null,
      { timeout: 120000 },
    )
    const error = await p.textContent('#problem')
    if (error) throw Error(error)
    await p.click('[data-panel="inspect"]')
    const [d] = await Promise.all([p.waitForEvent('download'), p.click('#save-run')])
    await d.saveAs('artifacts/teach/' + kind + '.json')
    const r = JSON.parse(await readFile(await d.path(), 'utf8'))
    console.log(kind, r.format, r.decisions.length, r.images.length, r.samples.length)
    await p.click('#inspect .back')
  }
} finally {
  await b.close()
  server.httpServer.closeAllConnections()
  await new Promise((r) => server.httpServer.close(r))
}
