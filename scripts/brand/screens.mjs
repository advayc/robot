// Screenshots of the built simulator for the overview page. Run after npm run build.
import { chromium } from 'playwright'
import { preview } from '../preview.mjs'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme })
  await page.goto(url)
  await page.waitForFunction(() => !document.querySelector('#run')?.disabled, null, { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(4000)
  await page.screenshot({ path: `.cache/brand/renders/app-${scheme}.png` })
  await page.close()
}
await browser.close()
await server.close()
