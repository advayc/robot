import assert from 'node:assert/strict'
import { downloadJson, withOfflinePage } from './offline-page.mjs'

export async function checkPause(page, clock, threshold, exact = false) {
  await page.waitForFunction(
    ([id, t]) => parseFloat(document.querySelector(id).textContent) > t,
    [clock, threshold],
  )
  await page.getByRole('button', { name: 'Pause', exact }).click()
  const before = await page.locator(clock).innerText()
  await page.waitForTimeout(300)
  assert.equal(await page.locator(clock).innerText(), before)
  await page.getByRole('button', { name: 'Resume', exact }).click()
}

export async function checkCamera(page, name) {
  const camera = page.getByRole('button', { name, exact: true })
  await camera.click()
  assert.equal(await camera.getAttribute('aria-pressed'), 'true')
}

export async function checkDarkMode(page) {
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
}

export async function checkDiagram(image, url, name, types = ['arrow', 'text']) {
  await image.evaluate((img) => img.decode())
  const scene = await (await fetch(url + 'media/diagrams/' + name + '.excalidraw')).json()
  assert.equal(scene.type, 'excalidraw')
  for (const type of types)
    assert.ok(
      scene.elements.some((el) => el.type === type),
      name + ': ' + type,
    )
}

export async function checkMobileDiagram(page, url, name, types) {
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await checkDiagram(page.locator('img[src*="' + name + '.svg"]'), url, name, types)
}

export function withPassPage(diagram, run) {
  const options = { viewport: { width: 1100, height: 760 }, acceptDownloads: true, timeout: 150000 }
  return withOfflinePage(options, async ({ page, url, errors }) => {
    const state = (expected) =>
      page.waitForFunction((s) => document.querySelector('#pass-status')?.dataset.state === s, expected, {
        polling: 200,
        timeout: options.timeout,
      })
    await page.goto(url + 'humanoid-pass')
    await state('ready')
    assert.equal(await page.locator('#pass-canvas').getAttribute('data-mapped-bodies'), '60')
    async function play(name, { exact = false, pause = false }) {
      await page.getByRole('button', { name, exact }).click()
      if (pause) await checkPause(page, '#pass-time', 0.1, true)
      await state('done')
      const download = page.getByRole('button', { name: 'Download measured run' })
      const { result } = await downloadJson(page, download)
      assert.ok(result.recovered)
      assert.deepEqual(result.minFeet, [2, 2])
      assert.deepEqual(result.endPads, [8, 8])
      return result
    }
    await run({ page, play })
    await checkMobileDiagram(page, url, diagram)
    assert.deepEqual(errors, [])
  })
}
