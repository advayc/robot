import assert from 'node:assert/strict'
import { assertArenaReady, downloadJson, withOfflinePage } from './offline-page.mjs'

const options = {
  viewport: { width: 1280, height: 800 },
  chromeExecutable: process.env.CHROME_EXECUTABLE,
  timeout: 120000,
}
await withOfflinePage(options, async ({ page, url, errors }) => {
  await page.goto(url + 'arena/badminton-return?drill=smash')
  await assertArenaReady(page, '#bd-status', '#bd-error')
  assert.equal(await page.locator('#bd-mode').inputValue(), 'smash')
  await page.locator('#bd-start').click()
  await page.waitForFunction(() => document.querySelector('#bd-status')?.dataset.state === 'finished')
  assert.equal(await page.locator('#bd-contact').textContent(), 'Jump smash')
  await page.locator('#bd-training summary').click()
  const run = page.locator('#bd-run')
  const rows = page.locator('#bd-training tbody tr')
  async function batch() {
    await run.click()
    await run.waitFor({ state: 'visible' })
    assert.ok(await rows.count(), await page.locator('#bd-summary').textContent())
    return downloadJson(page, page.locator('#bd-export'))
  }
  await page.locator('#bd-count').fill('9')
  const shots = await batch()
  assert.equal(new Set(shots.trials.map((t) => t.drill)).size, 9)
  assert.ok(shots.trials[0].outcome.contacts.length >= 2)
  assert.equal(shots.trials[2].drill, 'drive')
  await rows.nth(2).getByRole('button').click()
  await page.waitForFunction(() =>
    ['running', 'finished'].includes(document.querySelector('#bd-status')?.dataset.state),
  )
  assert.equal(await page.locator('#bd-mode').inputValue(), 'drive')
  await page.locator('#bd-reset').click()

  await page.locator('#bd-drill').selectOption('net')
  await page.locator('#bd-operation').selectOption('train')
  const fit = await batch()
  assert.equal(fit.trials.length, 23)
  assert.equal(fit.validation[0].drill, 'net')
  assert.equal(Boolean(fit.policies.net), fit.validation[0].accepted)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await page.locator('#bd-operation').selectOption('simulate')
  await page.locator('#bd-count').fill('500')
  await run.click()
  await page.locator('#bd-stop').click()
  assert.match(await page.locator('#bd-summary').textContent(), /Stopped/)
  await page.locator('#bd-clear').click()
  assert.equal(await rows.count(), 0)
  assert.equal(await page.locator('#bd-saved').textContent(), '')
  assert.deepEqual(errors, [])
  console.log('Physical shot batches, replay, paired training, export, stop and reset passed.')
})
