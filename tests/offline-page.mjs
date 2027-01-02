import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

// Default to reproducible software rendering on CI. Opt into the device renderer for timing runs.
export const webglArgs =
  process.env.ROBOT_NATIVE_WEBGL === '1'
    ? ['--enable-unsafe-swiftshader']
    : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
// Chrome on macOS can still return a Metal adapter with --disable-webgpu alone.
export const noWebGPU = ['--disable-webgpu', '--disable-gpu']

export async function withOfflinePage(
  { timeout, checkConsole, chromeExecutable, extraArgs = [], ...options },
  run,
) {
  const server = await preview()
  let browser
  try {
    const url = server.resolvedUrls.local[0]
    const origin = new URL(url).origin
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || chromeExecutable || undefined,
      headless: true,
      args: [...webglArgs, ...extraArgs],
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
      if (timeout !== undefined) page.setDefaultTimeout(timeout)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
      })
      if (checkConsole)
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })
      return await run({ page, url, origin, errors, browser })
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

export async function downloadJson(page, control) {
  const [download] = await Promise.all([page.waitForEvent('download'), control.click()])
  return JSON.parse(await readFile(await download.path(), 'utf8'))
}

export async function assertArenaReady(page, status = '#arena-status', error = '#gym-error') {
  await page.waitForFunction(
    (id) => ['ready', 'error'].includes(document.querySelector(id)?.dataset.state),
    status,
  )
  assert.equal(
    await page.locator(status).getAttribute('data-state'),
    'ready',
    await page.locator(error).textContent(),
  )
}
