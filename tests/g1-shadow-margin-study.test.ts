import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  insideWithMargin,
  vetoOutsideMargin,
  MARGIN_PROTOCOL,
} from '../scripts/visual-shadow-margin/evaluate_margin'
import { ShadowGate } from '../scripts/visual-grounding-shadow/evaluate_pilot'
const red = { color: 'red' as const, forward: 1, left: 0.02, range: 1.0002, area: 4 },
  green = { ...red, color: 'green' as const, left: 1 },
  r = { markers: [red, green], uncertain: [] }
test('independent geometry margin covers every envelope edge, never invents or moves a target', () => {
  const m = 0.04
  assert.equal(insideWithMargin(1, 0, m), true)
  assert.equal(insideWithMargin(0.52, 0, m), false, 'standoff boundary')
  assert.equal(insideWithMargin(1.83, 0, m), false, 'far range boundary')
  assert.equal(insideWithMargin(1, 0.21, m), false, 'fixed lateral boundary')
  assert.equal(insideWithMargin(0.64, 0.19, m), false, 'relative lateral/forward ratio boundary')
  assert.equal(insideWithMargin(0.27, 0.0, m), false, 'forward boundary')
  assert.equal(insideWithMargin(1, 0, MARGIN_PROTOCOL.maxMarginM + 0.001), false, 'cap')
  assert.equal(insideWithMargin(1, 0, NaN), false, 'non-finite margin')
  const out = vetoOutsideMargin({ markers: [{ ...red, left: 0.21 }, green], uncertain: [] }, m)
  assert.deepEqual(out, { markers: [green], uncertain: ['red'] })
  assert.strictEqual(vetoOutsideMargin(r, m), r)
  assert.deepEqual(vetoOutsideMargin({ markers: [green], uncertain: ['red'] }, m), {
    markers: [green],
    uncertain: ['red'],
  })
})
test('geometric V2 shadow-only veto uses prior five-fresh gate, no auto restart after margin failure', () => {
  const g = new ShadowGate(),
    m = 0.04,
    d = (i: number) => ({ sequence: i, captureTime: i * 0.02, deliveryTime: i * 0.02, fault: 'none' })
  for (let i = 1; i < 5; i++) assert.equal(g.evaluate(vetoOutsideMargin(r, m), d(i)).eligible, false)
  assert.equal(g.evaluate(vetoOutsideMargin(r, m), d(5)).eligible, true)
  const invalid = { markers: [{ ...red, left: 0.21 }, green], uncertain: [] }
  const s = g.evaluate(vetoOutsideMargin(invalid, m), d(6))
  assert.equal(s.eligible, false)
  assert.equal(s.locked, true)
  for (let i = 7; i <= 14; i++) assert.equal(g.evaluate(vetoOutsideMargin(r, m), d(i)).eligible, false)
})

test('archived independent margin freeze and sealed result preserve both zero-unsafe outcomes and coverage cost', async () => {
  const { readFileSync } = await import('node:fs'),
    { createHash } = await import('node:crypto')
  const base = new URL('../reports/visual-shadow-margin/', import.meta.url),
    raw = readFileSync(new URL('frozen-margin.json', base)),
    cal = JSON.parse(raw.toString())
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    'aaef01ccc857842b1b8e8445617c82f13d84e9d9414e4b4c6314e8c02937756e',
  )
  assert.equal(cal.acceptedVisibleRedSamples, 1749)
  assert.equal(cal.marginM, 0.08377867155825272)
  assert.equal(cal.eligibleForHoldout, true)
  const summary = JSON.parse(readFileSync(new URL('heldout-summary.json', base), 'utf8'))
  assert.equal(summary.marginSha256, 'aaef01ccc857842b1b8e8445617c82f13d84e9d9414e4b4c6314e8c02937756e')
  assert.equal(summary.frames, 3200)
  assert.equal(summary.visionActuatorCalls, 0)
  assert.equal(summary.prior.trueRecommendations, 651)
  assert.equal(summary.margin.trueRecommendations, 584)
  assert.equal(summary.prior.unsafeRecommendations, 0)
  assert.equal(summary.margin.unsafeRecommendations, 0)
  assert.equal(summary.margin.faultRecommendations, 0)
  assert.equal(summary.coverage, 584 / 651)
  assert.equal(summary.feasibility, true)
  assert.equal(summary.observedUnsafeReduction, false)
  const fault = summary.episodes[7]
  assert.equal(fault.firstFaultTick, 101)
  assert.equal(fault.margin.eligibleImmediatelyBeforeFirstFault, true)
  assert.equal(fault.margin.firstHoldTick, 101)
  const sums = readFileSync(new URL('SHA256SUMS', base), 'utf8')
  for (const file of ['frozen-margin.json', 'heldout-summary.json']) {
    const sha = createHash('sha256')
      .update(readFileSync(new URL(file, base)))
      .digest('hex')
    assert.ok(sums.includes(sha + '  ' + file))
  }
})
test(
  'optional original raw margin archive: exact checksum and real active-to-fault chronology',
  { skip: !process.env.ROBOT_MARGIN_RAW_DIR },
  async () => {
    const { readFileSync } = await import('node:fs'),
      { createHash } = await import('node:crypto'),
      { gunzipSync } = await import('node:zlib'),
      { join } = await import('node:path')
    const dir = process.env.ROBOT_MARGIN_RAW_DIR!
    const base = new URL('../reports/visual-shadow-margin/', import.meta.url)
    const sums = readFileSync(new URL('SHA256SUMS', base), 'utf8').trim().split('\n')
    for (const line of sums) {
      const [sha, file] = line.split(/  +/)
      assert.equal(
        createHash('sha256')
          .update(readFileSync(join(dir, file)))
          .digest('hex'),
        sha,
        file,
      )
    }
    const full = JSON.parse(gunzipSync(readFileSync(join(dir, 'heldout-full-report.json.gz'))).toString())
    const fault = full.episodes[7]
    assert.equal(fault.firstFaultTick, 101)
    assert.equal(fault.margin.eligibleImmediatelyBeforeFirstFault, true)
    assert.equal(fault.traces[99].margin.eligible, true)
    assert.equal(fault.traces[100].margin.eligible, false)
    assert.equal(fault.traces[100].margin.reason, 'latched-hold')
    assert.ok(fault.traces.slice(100).every((x: { margin: { eligible: boolean } }) => !x.margin.eligible))
  },
)
