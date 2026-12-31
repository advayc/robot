import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

export async function withOfflinePage({ timeout, checkConsole, chromeExecutable, ...options }, run) {
  const server = await preview()
  let browser
  try {
    const url = server.resolvedUrls.local[0]
    const origin = new URL(url).origin
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || chromeExecutable || undefined,
      headless: true,
      args: process.env.ROBOT_NATIVE_WEBGL
        ? ['--enable-unsafe-swiftshader']
        : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    })
    const context = await browser.newContext(options)
    try {
      const errors = []
      await context.route('**/*', (route) => {
        const target = new URL(route.request().url())
        if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol))
          return route.continue()
        errors.push('Unexpected external URL ' + target.href)
        return route.abort()
      })
      const page = await context.newPage()
      page.setDefaultTimeout(timeout)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
      })
      if (checkConsole)
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })
      await run({ page, url, origin, errors })
    } finally {
      await context.close()
    }
  } finally {
    try {
      await browser?.close()
    } finally {
      await server.close()
    }
  }
}

export async function assertArenaReady(page) {
  await page.waitForFunction(() =>
    ['ready', 'error'].includes(document.querySelector('#arena-status')?.dataset.state),
  )
  assert.equal(
    await page.locator('#arena-status').getAttribute('data-state'),
    'ready',
    await page.locator('#gym-error').textContent(),
  )
}
