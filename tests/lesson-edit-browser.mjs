// Time the production file input through validation, fitting, saving and the updated result.
// Run against either static export. Assert the persisted data, never a machine-specific speed.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withOfflinePage } from './offline-page.mjs'

const template = (await readFile('examples/editor.jsonl', 'utf8'))
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
  .find((row) => row.robot === 'arms')
const lessons = Array.from({ length: 96 }, (_, i) => {
  const row = structuredClone(template)
  row.phrase = 'conduct my orchestra ' + (i + 100)
  row.motion.poses = Array.from({ length: 10 }, (_, j) => {
    const targets = template.motion.poses[j % 2].targets.slice()
    targets[0] += ((i + 1) * 11 + j) / 10000
    return { targets, seconds: 0.8 }
  })
  return row
})

await withOfflinePage({ timeout: 90000, reducedMotion: 'reduce' }, async ({ page, url, errors }) => {
  await page.goto(url + '?robot=arms')
  await page.waitForSelector('#status[data-state="ready"]')
  await page.click('#train')
  await page.context().setOffline(true)
  if (process.argv.includes('--slow-cpu')) {
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  }
  const warmup = 2,
    measured = 11
  const samples = await page.evaluate(
    async ({ rows, warmup, measured }) => {
      const input = document.querySelector('#file')
      const button = document.querySelector('#import')
      const result = document.querySelector('#file-result')
      const paint = () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      async function upload(batch) {
        const transfer = new DataTransfer()
        transfer.items.add(new File([batch.map((x) => JSON.stringify(x)).join('\n')], 'examples.jsonl'))
        input.files = transfer.files
        const complete = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(Error('Lesson import timed out')), 60000)
          const observer = new MutationObserver(() => {
            if (!button.disabled) {
              clearTimeout(timeout)
              observer.disconnect()
              resolve()
            }
          })
          observer.observe(button, { attributeFilter: ['disabled'] })
        })
        const start = performance.now()
        input.dispatchEvent(new Event('change', { bubbles: true }))
        await complete
        const elapsed = performance.now() - start
        if (!result.textContent.startsWith('Trained on ')) throw Error(result.textContent)
        await paint()
        return { elapsed, twoFrames: performance.now() - start }
      }
      await upload(rows)
      const edits = []
      const edited = rows.at(-1)
      const original = edited.motion.poses[0].targets[0]
      for (let i = 0; i < warmup + measured; i++) {
        edited.motion.poses[0].targets[0] = original + (i + 1) * 0.002
        const timing = await upload([edited])
        if (i >= warmup) edits.push(timing)
      }
      return { edits, saved: localStorage.getItem('robot.training.v1') }
    },
    { rows: lessons, warmup, measured },
  )
  lessons.at(-1).motion.poses[0].targets[0] += (warmup + measured) * 0.002
  assert.deepEqual(
    samples.saved
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    lessons,
  )
  assert.equal(await page.locator('.saved-row').count(), lessons.length)
  assert.deepEqual(errors, [])
  for (const key of ['elapsed', 'twoFrames']) {
    const values = samples.edits.map((v) => v[key]).sort((a, b) => a - b)
    console.log(
      key,
      'median',
      values[Math.floor(measured / 2)].toFixed(1),
      'ms, p90',
      values[Math.floor(measured * 0.9)].toFixed(1),
      'ms',
    )
  }
})
