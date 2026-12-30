import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1100, height: 800 },
  colorScheme: 'light',
  reducedMotion: 'reduce',
  acceptDownloads: true,
  checkConsole: true,
  timeout: 240000,
}

export async function withReciprocalPage(run) {
  await withOfflinePage(options, async ({ page, url, errors }) => {
    const state = (s) =>
      page.waitForFunction((s) => document.querySelector('#arena-status')?.dataset.state === s, s, {
        polling: 250,
        timeout: 240000,
      })
    await page.goto(url + 'arena/reciprocal')
    await state('ready')
    const canvas = page.locator('#gym-canvas')
    assert.equal(await canvas.getAttribute('data-mapped-bodies'), '60')
    assert.equal(await canvas.getAttribute('data-players'), '2')
    assert.equal(await canvas.getAttribute('data-visual-triangles'), '786540')
    assert.equal(await page.locator('#exchange-scenario option').count(), 41)
    const proof = await page.locator('.gym-details .exchange-proof').innerText()
    assert.match(proof, /Calibrated return bank\s+19\/20\b/)
    assert.match(proof, /Wider stress bank\s+9\/20\b/)
    assert.match(await page.locator('main').innerText(), /not a complete basketball match/)
    console.log('Actual reciprocal route ready: two G1 CAD bodies, 60 real bindings, 41 reset cases')

    const freeze = async () => {
      await page.locator('#exchange-render-pause').click()
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'true')
      assert.equal(await page.locator('#exchange-view-status').isVisible(), true)
    }
    const unfreeze = async () => {
      await page.locator('#exchange-render-pause').click()
      assert.equal(await canvas.getAttribute('data-rendering-paused'), 'false')
      await page.waitForFunction(() => {
        const c = document.querySelector('#gym-canvas')
        return c?.getAttribute('data-rendered-physical-time') === c?.getAttribute('data-physical-time')
      })
    }
    async function trial(scenario, button, progress) {
      await page.locator('#exchange-scenario').selectOption(scenario)
      await page.locator(button).click()
      const start = Date.now()
      if (progress) await waitForTrial(page, start, progress)
      else await state('done')
      const download = page.waitForEvent('download')
      await page.locator('#exchange-export').click()
      const result = JSON.parse(await readFile(await (await download).path(), 'utf8'))
      assert.equal(result.ballRespawns, 0)
      assert.equal(result.valid, true)
      return { result, start }
    }
    await run({ page, canvas, errors, trial, freeze, unfreeze })
  })
}

async function waitForTrial(page, start, progress) {
  while (true) {
    const snapshot = await page.evaluate(() => ({
      status: document.querySelector('#arena-status')?.getAttribute('data-state'),
      time: document.querySelector('#gym-canvas')?.getAttribute('data-physical-time'),
      error: document.querySelector('#gym-error')?.textContent,
    }))
    if (snapshot.status === 'done') return
    assert.notEqual(snapshot.status, 'error', snapshot.error || 'runtime error')
    const elapsed = Date.now() - start
    assert.ok(elapsed < 360000, 'physical browser trial timed out: ' + JSON.stringify(snapshot))
    progress(snapshot.time, elapsed)
    await new Promise((resolve) => setTimeout(resolve, 8000))
  }
}
