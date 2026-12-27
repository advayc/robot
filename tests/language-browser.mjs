// Score the exported browser policy one sentence at a time. Keep the labels,
// controller, planner and any local teaching examples out of the worker.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from '../scripts/preview.mjs'

const cases = (await readFile('training/conversation_holdout.jsonl', 'utf8'))
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
assert.equal(cases.length, 120)
const model = await readFile(process.argv[2] ?? 'public/model/policy.onnx')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = {
  policy_sha256: sha(model),
  encoder_sha256: sha(await readFile('dist/model/model_quint8_avx2.onnx')),
  n: cases.length,
  correct: { intent: 0, references: 0, comparison: 0, exact: 0 },
  exact_by_robot: { biped: 0, quad: 0, spot: 0, arms: 0 },
  errors: [],
}
const server = await preview()
const browser = await chromium.launch({
  channel:
    process.env.CHROME_CHANNEL ?? (existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined),
  executablePath: process.env.CHROME_EXECUTABLE,
})
try {
  const page = await browser.newPage()
  const base = server.resolvedUrls.local[0]
  let loaded = false
  await page.route(base + 'model/policy.onnx', async (r) => {
    loaded = true
    await r.fulfill({ body: model, contentType: 'application/octet-stream' })
  })
  await page.goto(base + 'learn')
  const predictions = await page.evaluate(
    async (prompts) => {
      const worker = new Worker('/runtime/policy-worker.js', { type: 'module' })
      let id = 0
      const send = (message) =>
        new Promise((resolve, reject) => {
          worker.onerror = (error) => reject(new Error(error.message))
          worker.onmessage = ({ data }) =>
            data.error ? reject(new Error(data.error)) : resolve(data.result)
          worker.postMessage({ ...message, id: ++id })
        })
      try {
        await send({ base: location.origin + '/' })
        const pixels = new Uint8Array(96 * 96 * 4).fill(218)
        const pose = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0 }
        const rows = []
        for (const { robot, phrase } of prompts) {
          const d = await send({ input: { robot, text: phrase, pixels, pose, basic: true } })
          rows.push({
            predicted: [d.confidence < 0.5 ? 'unknown' : d.skill, ...d.references, d.order],
            confidence: +d.confidence.toFixed(3),
          })
        }
        return rows
      } finally {
        worker.terminate()
      }
    },
    cases.map(({ robot, phrase }) => ({ robot, phrase })),
  )
  assert.ok(loaded, 'The worker must load the requested weights')
  for (const [i, row] of cases.entries()) {
    const { expected, robot } = row
    const { predicted } = predictions[i]
    const correct = report.correct
    const intent = predicted[0] === expected[0]
    const refs = predicted[1] === expected[1] && predicted[2] === expected[2]
    const order = predicted[3] === expected[3]
    correct.intent += +intent
    correct.references += +refs
    correct.comparison += +order
    if (intent && refs && order) {
      correct.exact++
      report.exact_by_robot[robot]++
    } else report.errors.push({ ...row, ...predictions[i] })
  }
  const path = 'artifacts/browser-language-' + report.policy_sha256.slice(0, 12) + '.json'
  await mkdir('artifacts', { recursive: true })
  await writeFile(path, JSON.stringify(report, null, 2) + '\n')
  console.log(path, report.correct, report.exact_by_robot)
  if (!process.argv[2]) {
    const recorded = JSON.parse(await readFile('reports/simulator/browser-language.json', 'utf8'))
    assert.equal(report.policy_sha256, recorded.policy_sha256)
    assert.equal(report.encoder_sha256, recorded.encoder_sha256)
    assert.deepEqual(report.correct, recorded.correct)
    assert.deepEqual(report.exact_by_robot, recorded.exact_by_robot)
  }
} finally {
  await browser.close()
  await server.close()
}
