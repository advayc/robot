// Execute real 96 x 96 WebGL camera observations, ONNX and MuJoCo in one page.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { buildBrowser } from '../scripts/build-browser.mjs'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
const seed = Number(process.argv[2] ?? 24680),
  trials = Number(process.argv[3] ?? 12)
assert.ok(
  Number.isSafeInteger(seed) && Number.isSafeInteger(trials) && trials > 0,
  'Use an integer seed and a positive trial count',
)
await buildBrowser()
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
})
await server.listen()
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
const browser = await chromium.launch({ channel, headless: true, args: ['--enable-unsafe-swiftshader'] })
const results = [],
  errors = []
try {
  const p = await browser.newPage({ viewport: { width: 850, height: 660 }, reducedMotion: 'reduce' })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(server.resolvedUrls.local[0] + 'tests/render.html')
  await p.waitForFunction(() => typeof window.measure === 'function')
  for (const [kind, servos] of [
    ['biped', 7],
    ['quad', 4],
    ['quad', 6],
    ['spot', 12],
    ['arms', 18],
  ]) {
    const init = await p.evaluate(([k, n]) => window.sceneFor(k, n), [kind, servos])
    assert.equal(init.errors.length, kind === 'arms' ? 6 : 4)
    const stable = await p.evaluate(() => {
      const { stage } = window
      const measure = () => [...stage.sense(), ...stage.sense({ x: 0.045, y: -0.034, scale: 0.28 })]
      stage.setDark(false)
      stage.setGrid(true)
      stage.render(performance.now())
      const original = measure()
      stage.setDark(true)
      stage.setGrid(false)
      stage.render(performance.now())
      const changed = measure()
      stage.setGrid(true)
      stage.render(performance.now())
      return original.every((n, i) => n === changed[i])
    })
    assert.ok(stable, kind + ' sensor changed when switching appearance')
    const name = kind === 'quad' ? kind + servos : kind
    for (let i = 0; i < trials; i++) {
      const testSeed = seed + results.length * 4139
      try {
        const row = await p.evaluate(([s, j]) => window.measure(s, j), [testSeed, i % 12])
        results.push({ body: name, ...row })
        if (!row.ok) console.error('Miss', name, row)
      } catch (e) {
        results.push({ body: name, seed: testSeed, ok: false, error: e.message.split('\n')[0] })
        console.error('Failure', name, i, e.message.slice(0, 210))
      }
    }
    console.log(name, results.filter((r) => r.body === name && r.ok).length, '/', trials)
  }
  await mkdir('artifacts', { recursive: true })
  await writeFile(
    'artifacts/camera-' + seed + '.json',
    JSON.stringify({ seed, results, errors }, null, 2) + '\n',
  )
  assert.deepEqual(errors, [])
  assert.equal(results.length, 5 * trials)
  assert.ok(results.every((r) => r.ok))
} finally {
  await browser.close()
  server.httpServer.closeAllConnections()
  await server.close()
}
