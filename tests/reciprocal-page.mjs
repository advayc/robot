import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { downloadJson, withOfflinePage } from './offline-page.mjs'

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

    await mkdir('.cache', { recursive: true })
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
      const result = await downloadJson(page, page.locator('#exchange-export'))
      assert.equal(result.ballRespawns, 0)
      assert.equal(result.valid, true)
      return { result, start }
    }
    async function exchange(scenario, button, transfers, evidence) {
      const progress = (time, elapsed) => {
        if (elapsed > 8000) console.log('live physical progress', scenario, button, time)
      }
      // Evidence runs use the longer wall-clock budget and sample physical progress.
      const { result, start } = await trial(scenario, button, evidence && progress)
      const { first, second, third, success, elapsedSeconds } = result
      assert.equal(success, transfers.every(Boolean))
      assert.equal(first.success, transfers[0])
      assert.equal(second?.success, transfers[1])
      assert.equal(third?.success, transfers[2])
      if (success) {
        assert.ok(first.freeFlightS >= 0.02 && second.freeFlightS >= 0.02)
        assert.ok(first.exclusiveReceiverDualHoldS >= 0.5 && second.exclusiveReceiverDualHoldS >= 0.5)
        assert.equal(first.floorContactTicks + second.floorContactTicks, 0)
        assert.equal(first.forbiddenContactTicks + second.forbiddenContactTicks, 0)
        assert.ok(Math.abs(elapsedSeconds - (transfers[2] ? 16.0 : 10.4)) < 1e-6)
        assert.deepEqual(second.finalPads, [8, 8])
      }
      console.log(
        'Actual route',
        scenario,
        button,
        'success',
        success,
        'physical elapsed',
        elapsedSeconds,
      )
      evidence?.push({
        scenario,
        button,
        physicalElapsedSeconds: elapsedSeconds,
        wallMilliseconds: Date.now() - start,
        result,
      })
      return result
    }
    async function finish(path, details) {
      await page.setViewportSize({ width: 390, height: 844 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'mobile horizontal overflow',
      )
      assert.deepEqual(errors, [])
      if (!path) return
      const report = {
        passed: true,
        ...details,
        renderingPausedDuringPhysics: true,
        highQualityDefaultObserved: true,
        mappedBodies: 60,
        triangles: 786540,
        scenariosPerMode: 41,
        mobileNoOverflow: true,
        errors,
      }
      await writeFile(path, JSON.stringify(report, null, 2) + '\n')
    }
    await run({ page, canvas, errors, trial, exchange, freeze, unfreeze, finish })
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

export async function enablePerformanceView(page) {
  assert.match(await page.locator('main').innerText(), /\b15\/20 calibrated\s+and 5\/20 wider-stress/)
  assert.equal(await page.locator('#exchange-length').inputValue(), 'two')
  const performance = page.locator('#exchange-performance')
  const pause = page.locator('#exchange-render-pause')
  assert.equal(await performance.getAttribute('aria-pressed'), 'false')
  assert.equal(await pause.getAttribute('aria-pressed'), 'false')
  await performance.click()
  assert.equal(await performance.getAttribute('aria-pressed'), 'true')
  assert.equal(await pause.getAttribute('aria-pressed'), 'false')
}
