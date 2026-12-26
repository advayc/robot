import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { evaluateHeldout, QUALIFICATION } from '../scripts/visual-grounder-v2/evaluate'
import { VisibilityGate } from '../scripts/visual-grounder-v2/visibility-gate'
const frozen = (name: string) =>
  JSON.parse(readFileSync(new URL(`../reports/visual-grounder-v2/${name}.json`, import.meta.url), 'utf8'))
test('independent sealed V2 native camera holdout reproduces entire frozen report and qualification', async () => {
  const r = await evaluateHeldout()
  assert.deepEqual(r, frozen('heldout-typescript'))
  assert.deepEqual(r.qualification, QUALIFICATION)
  assert.equal(r.outcome.qualified, true)
  assert.equal(r.overall.combined.unsafeVisible, 3)
  assert.equal(r.overall.v2.unsafeVisible, 0)
  assert.equal(r.overall.v2.unsafeAbsent, 0)
  assert.equal(r.overall.v2.visibleCorrect, 271)
  assert.equal(r.overall.v2.correct, 395)
  assert.equal(r.overall.v2.abstained, 181)
})
test('visibility gate can only preserve or veto a proposal, not alter a position or invent absence', () => {
  const gate = new VisibilityGate(frozen('visibility-gate-frozen')),
    m = { color: 'red' as const, forward: 1, left: 0.1, range: 1.005, area: 4 },
    reading = { markers: [m], uncertain: ['blue' as const] }
  assert.deepEqual(gate.apply(reading, [{ marker: m, fullScore: 0.9 }]), reading)
  assert.deepEqual(gate.apply(reading, [{ marker: m, fullScore: 0.1 }]), {
    markers: [],
    uncertain: ['blue', 'red'],
  })
  assert.throws(() => gate.apply(reading, []), /missing RGB-derived/)
  assert.throws(() => gate.score(new Uint8Array(17), m), /actual frame shape/)
})
