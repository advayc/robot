// Usage: node scripts/brand/capture.mjs  (writes PNG renders to .cache/brand/renders)
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { writeFile, mkdir } from 'node:fs/promises'
const shots = {
  biped: { robot: 'biped', ctrl: { 4: -1.5, 5: -0.4 }, az: -0.5, el: 0.2, dist: 0.8, z: 0.13 },
  quad: { robot: 'quad', az: -0.75, el: 0.42, dist: 0.78, z: 0.05 },
  spot: { robot: 'spot', az: -0.85, el: 0.3, dist: 2.35, z: 0.3 },
  arms: { robot: 'arms', az: -0.4, el: 0.36, dist: 3.1, z: 0.42 },
}
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 1200 } })
page.on('pageerror', (e) => console.error(e.message))
await page.goto(server.resolvedUrls.local[0] + 'scripts/brand/capture.html')
await page.waitForFunction(() => !!window.capture)
await mkdir('.cache/brand/renders', { recursive: true })
for (const [name, shot] of Object.entries(shots)) {
  const size = name === 'biped' ? [1200, 1400] : [1400, 1050]
  const data = await page.evaluate(([s, w, h]) => window.capture(s, w, h), [shot, ...size])
  await writeFile(`.cache/brand/renders/${name}.png`, Buffer.from(data.split(',')[1], 'base64'))
  console.log(name)
}
await browser.close()
await server.close()
