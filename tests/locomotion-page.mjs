import { withOfflinePage } from './offline-page.mjs'

// Both import workflows exercise the WASM fallback in a fresh browser.
const options = {
  viewport: { width: 1240, height: 800 },
  reducedMotion: 'reduce',
  extraArgs: ['--disable-webgpu'],
  timeout: 90000,
}

export function withLocomotionPage(run) {
  return withOfflinePage(options, async ({ page, url, errors }) => {
    const state = (expected) =>
      page.waitForFunction((s) => document.querySelector('#status').dataset.state === s, expected)
    const load = async (stem) => {
      await page.locator('#locomotion-files').setInputFiles([stem + '.json', stem + '.onnx'])
      await page.waitForFunction(() => !document.querySelector('#locomotion-import').disabled)
    }
    page.on('console', (e) => {
      if (e.type() === 'error') console.error(e.text())
    })
    await page.goto(url)
    await state('ready')
    await run({ page, state, load, errors })
  })
}
