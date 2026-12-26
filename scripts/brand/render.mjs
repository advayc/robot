// Renders the social card and PNG icons from the brand sources.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
page.on('pageerror', (e) => console.error(e.message))
await page.goto(base + 'scripts/brand/share.html')
await page.waitForFunction(() => window.ready)
await page.screenshot({ path: 'public/brand/share.png' })
const svg = await readFile('public/brand/mark.svg', 'utf8')
for (const [name, size] of [['icon-32.png', 32], ['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  const p = await browser.newPage({ viewport: { width: size, height: size } })
  await p.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  await p.screenshot({ path: 'public/brand/' + name, omitBackground: true })
  await p.close()
}
await browser.close()
await server.close()
