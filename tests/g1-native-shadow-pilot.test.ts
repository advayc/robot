import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { evaluatePilot, ShadowGate } from '../scripts/visual-grounding-shadow/evaluate_pilot'
const m = { color: 'red' as const, forward: 1.2, left: 0.01, range: 1.20004, area: 4 },
  r = { markers: [m], uncertain: [] },
  d = (seq: number, fault = 'none') => ({
    sequence: seq,
    captureTime: seq * 0.02,
    deliveryTime: seq * 0.02,
    fault,
  })
test('shadow-only guard requires five fresh frames, latches on stale/fault/loss, never automatically resumes', () => {
  for (const failure of [
    'stale-duplicated-sequence',
    'invalid-frame-shape',
    'context-loss',
    'unsupported-language',
    'hidden-tab-pause',
    'lost',
  ]) {
    const g = new ShadowGate()
    for (let i = 1; i < 5; i++) assert.equal(g.evaluate(r, d(i)).eligible, false)
    assert.equal(g.evaluate(r, d(5)).eligible, true)
    const invalid = failure === 'lost' ? { markers: [], uncertain: ['red' as const] } : r
    const z = g.evaluate(invalid, d(6, failure === 'lost' ? 'none' : failure))
    assert.equal(z.eligible, false)
    assert.equal(z.locked, true)
    for (let i = 7; i <= 14; i++) assert.equal(g.evaluate(r, d(i)).eligible, false)
  }
  const stale = new ShadowGate()
  for (let i = 1; i <= 5; i++) stale.evaluate(r, d(i))
  assert.equal(
    stale.evaluate(r, { sequence: 5, captureTime: 0.1, deliveryTime: 0.26, fault: 'none' }).eligible,
    false,
  )
})
test('compact exact native shadow summary retains the real unsafe boundary and no actuation', () => {
  const bytes = readFileSync(new URL('../reports/visual-grounding-shadow/summary.json', import.meta.url))
  const expected = JSON.parse(bytes.toString())
  const manifest = readFileSync(
    new URL('../reports/visual-grounding-shadow/SHA256SUMS', import.meta.url),
    'utf8',
  )
  assert.ok(manifest.includes(createHash('sha256').update(bytes).digest('hex') + '  summary.json'))
  assert.equal(expected.frames, 3200)
  assert.equal(expected.colorDecisions, 9600)
  assert.equal(expected.visionActuatorCalls, 0)
  assert.equal(expected.totals['visibility-v2'].falseVisible, 0)
  assert.equal(expected.totals['visibility-v2'].falseAbsent, 0)
  assert.equal(expected.shadowTotals['visibility-v2'].unsafeRecommendations, 1)
  assert.equal(expected.shadowTotals['visibility-v2'].faultRecommendations, 0)
  const e = expected.episodes[6].shadow['visibility-v2']
  assert.equal(e.unsafe[0].tick, 114)
  assert.equal(e.firstHoldTickAfterEligible, 115)
})
test(
  'optional exact full raw-bank shadow replay (raw archive separately retained)',
  { skip: !process.env.ROBOT_SHADOW_RAW_DIR },
  async () => {
    const dir = process.env.ROBOT_SHADOW_RAW_DIR!
    const expected = JSON.parse(gunzipSync(readFileSync(join(dir, 'full-report.json.gz'))).toString())
    const manifest = readFileSync(
      new URL('../reports/visual-grounding-shadow/SHA256SUMS', import.meta.url),
      'utf8',
    )
    for (const line of manifest.trim().split('\n')) {
      const [sha, name] = line.split('  ')
      assert.equal(
        createHash('sha256')
          .update(readFileSync(join(dir, name)))
          .digest('hex'),
        sha,
        name,
      )
    }
    const actual = await evaluatePilot(dir)
    assert.deepEqual(actual, expected)
  },
)
