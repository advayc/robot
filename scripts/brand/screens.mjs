// Screenshots of the built simulator for the overview page. Run after npm run build.
import { chromium } from 'playwright'
import { preview } from '../preview.mjs'
const server = await preview()
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: scheme,
    })
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('#status[data-state="ready"]').waitFor({ timeout: 120000 })
    await page.locator('#run:enabled').waitFor()
    await page.screenshot({ path: `.cache/brand/renders/app-${scheme}.png` })
    await page.close()
  }
} finally {
  await Promise.all([browser?.close(), server.close()])
}
