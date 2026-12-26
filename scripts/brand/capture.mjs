import { chromium } from 'playwright'
import { createServer } from 'vite'
import { writeFile, mkdir } from 'node:fs/promises'
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 900, height: 1100 } })
page.on('pageerror', (e) => console.error(e.message))
await page.goto(server.resolvedUrls.local[0] + 'scripts/brand/capture.html')
await page.waitForFunction(() => !!window.capture)
const opts = JSON.parse(process.argv[2] ?? '{"hands":[0,0],"az":-0.45,"el":0.22}')
const out = process.argv[3] ?? '.cache/brand'
await mkdir(out, { recursive: true })
const r = await page.evaluate((o) => window.capture(o), opts)
for (const k of ['color', 'mask']) await writeFile(`${out}/${k}.png`, Buffer.from(r[k].split(',')[1], 'base64'))
await browser.close(); await server.close()
