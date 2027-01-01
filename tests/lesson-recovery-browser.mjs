import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withOfflinePage } from './offline-page.mjs'

const key = 'robot.training.v1'
const saved = [
  { robot: 'biped', phrase: 'zigzag', skill: 'wave' },
  { robot: 'biped', phrase: 'welcome home', skill: 'salute' },
]
const original = saved.map((lesson) => JSON.stringify(lesson)).join('\n') + '\n'
await withOfflinePage({ timeout: 60000, reducedMotion: 'reduce' }, async ({ page, url, errors }) => {
  const stored = () => page.evaluate((key) => localStorage.getItem(key), key)
  const put = (value) => page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, value])
  async function download(button) {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
    return readFile(await file.path(), 'utf8')
  }
  const teach = async () => {
    await page.fill('#cue', 'a new greeting')
    await page.selectOption('#action', 'wave')
    await page.click('#learn')
    await page.waitForSelector('#teach-outcome.error')
  }
  await page.goto(url)
  await page.waitForSelector('#status[data-state="ready"]')
  await put(original)
  await page.reload()
  await page.waitForSelector('#status[data-state="ready"]')
  await page.selectOption('#speed', '4')
  await page.click('#train')
  assert.equal(await page.locator('.saved-run').count(), 2, await page.textContent('#file-result'))
  assert.equal(await download(page.locator('#export')), original)
  await page.locator('.saved-run').first().click()
  await page.waitForSelector('#status[data-state="done"]')
  assert.match(await page.textContent('#last-decision'), /Local example/)
  assert.ok(Math.abs(parseFloat(await page.textContent('#coord-a'))) < 0.02)

  // A different tab saves a change. Keep that version intact and the unsaved edit exportable.
  await put(original + '{invalid}')
  await page.click('#train')
  await teach()
  assert.equal(await stored(), original + '{invalid}')
  assert.match(await download(page.locator('#export')), /a new greeting/)

  // Even a complete restore failure must leave both versions recoverable.
  await page.reload()
  await page.waitForSelector('#status[data-state="ready"]')
  await page.click('#train')
  assert.match(await page.textContent('#file-result'), /Could not restore/)
  await teach()
  assert.equal(await stored(), original + '{invalid}')
  assert.equal(
    await download(page.getByRole('button', { name: 'Download original lessons' })),
    await stored(),
  )
  assert.equal(JSON.parse(await download(page.locator('#export'))).phrase, 'a new greeting')
  assert.deepEqual(errors, [])
})
