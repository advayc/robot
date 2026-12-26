// Fresh browser, no saved examples. Imported policy must contain the custom skills itself.
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'
import assert from 'node:assert/strict'
const file = process.argv.slice(2).find((x) => !x.startsWith('--')) ?? 'artifacts/tuned/policy.onnx'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const channel =
  process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined)
const browser = await chromium.launch({ channel, headless: true, args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1060, height: 760 }, reducedMotion: 'reduce' })
  const state = async (expected) =>
    page.waitForFunction(
      (expected) => document.querySelector('#status').dataset.state === expected,
      expected,
    )
  await page.goto(server.resolvedUrls.local[0])
  await state('ready')
  await page.selectOption('#speed', '4')
  await page.click('#train')
  assert.equal(await page.locator('.saved-run').count(), 0)
  await page.locator('#file').setInputFiles(file)
  await page.waitForSelector('#revert')
  await page.click('#teach .back')
  const cases = [
    ['biped', 'start the welcome ceremony', 2],
    ['quad', 'check the doors', 2],
    ['spot', 'show respect', 1],
    ['arms', 'please pack my order', 2],
  ]
  for (const filename of ['poses', ...(process.argv.includes('--editor') ? ['editor'] : [])]) {
    for (const line of readFileSync('examples/' + filename + '.jsonl', 'utf8')
      .trim()
      .split('\n')) {
      const row = JSON.parse(line)
      const expected = row.motion.poses.reduce((n, p) => n + p.seconds, 0) + 0.85 + 0.12 + 0.16
      cases.push([row.robot, row.phrase, 1, expected])
    }
  }
  for (const [body, command, count, duration] of cases) {
    await page.click('#reset')
    await state('ready')
    await page.click('[data-robot="' + body + '"]')
    await state('ready')
    await page.fill('#prompt', command)
    await page.click('#run')
    await page.waitForFunction(
      () => ['done', 'error'].includes(document.querySelector('#status').dataset.state),
      undefined,
      { timeout: 120000 },
    )
    const output = await page.textContent('#activity')
    assert.equal(await page.textContent('#problem'), '')
    assert.ok(output.startsWith(String(count)), body + ' executed ' + output)
    const t = parseFloat(await page.textContent('#time'))
    if (duration) {
      assert.ok(Math.abs(t - duration) < 0.025, command + ' ran for ' + t + ' s instead of ' + duration)
      await page.click('[data-panel="inspect"]')
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-run')])
      const log = JSON.parse(readFileSync(await download.path(), 'utf8'))
      assert.equal(log.decisions.at(-1).skill, 'movement')
      assert.ok(
        log.samples.some((s) =>
          s.controls.some((v, i) => Math.abs(v - log.samples[0].controls[i]) > 0.005),
        ),
      )
      await page.click('#inspect .back')
    }
    console.log(body, command, output, t)
  }
} finally {
  await browser.close()
  server.httpServer.closeAllConnections()
  await new Promise((r) => server.httpServer.close(r))
}
