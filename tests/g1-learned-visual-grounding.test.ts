import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { evaluate } from '../scripts/visual-grounder/evaluate'
import {
  loadGrounder,
  conservativeLearnedReading,
  enforceDiagnosticOnly,
} from '../src/embodiments/learned-g1/learned-marker-grounder'
import { parseInstruction } from '../src/embodiments/learned-g1/language'
import { answerQuery, type SceneReading } from '../src/embodiments/learned-g1/marker-sensor'
const frozen = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../reports/visual-grounder/${name}-typescript.json`, import.meta.url), 'utf8'),
  )
const raw = () =>
  readFileSync(new URL('../public/policies/visual-grounder/marker-grounder.json', import.meta.url))
test('frozen model rejects a corrupted artifact and incompatible input', async () => {
  const model = await loadGrounder(raw())
  assert.throws(() => model.read(new Uint8Array(12)), /invalid actual camera frame shape/)
  const wrong = raw()
  wrong[20] ^= 1
  await assert.rejects(() => loadGrounder(wrong), /artifact digest/)
})
test('validation and holdout actual native RGB, unchanged baseline, trained model, fixed disagreement veto', async () => {
  const val = await evaluate('val'),
    heldout = await evaluate('heldout')
  assert.deepEqual(val.report, frozen('validation'))
  assert.deepEqual(heldout.report, frozen('heldout'))
  assert.equal(val.report.images, 96)
  assert.equal(heldout.report.images, 160)
  const l = heldout.report.overall.learned,
    c = heldout.report.overall.combined,
    b = heldout.report.overall.baseline
  assert.equal(b.correct, 249)
  assert.equal(b.unsafeVisible, 28)
  assert.equal(b.unsafeAbsent, 141)
  assert.equal(l.correct, 353)
  assert.equal(l.abstained, 126)
  assert.equal(l.unsafeVisible, 1)
  assert.equal(l.unsafeAbsent, 0)
  assert.equal(c.correct, 351)
  assert.equal(c.abstained, 128)
  assert.equal(c.unsafeVisible, 1)
  assert.equal(c.unsafeAbsent, 0)
  assert.equal(c.unsafe[0].index, 123)
  assert.equal(c.unsafe[0].truth, 'uncertain')
  assert.equal(c.unsafe[0].color, 'red')
  // Preserve a physically observed confident false confirmation as an explicit
  // regression: a diagnostic question may describe it, but neither a grounded
  // plan nor condition can dispatch motion using this result.
  const x = heldout.readings.find((x) => x.row.index === 123)!
  assert.match(answerQuery({ kind: 'where', color: 'red' }, x.combined), /red marker:/)
  assert.throws(
    () => enforceDiagnosticOnly(parseInstruction('walk toward red'), 'learned', 'plain'),
    /read-only/,
  )
  assert.throws(
    () =>
      enforceDiagnosticOnly(
        parseInstruction('if red is visible, walk toward red, otherwise stand'),
        'learned',
        'plain',
      ),
    /read-only/,
  )
  const ambiguous = heldout.readings.find(
    (x) => x.row.challenge === 5 && x.combined.uncertain.length > 0,
  )!
  assert.ok(ambiguous)
  assert.throws(
    () => answerQuery({ kind: 'where', color: ambiguous.combined.uncertain[0] }, ambiguous.combined),
    /ambiguous/,
  )
})
test('diagnostic guard prevents all learned or nonplain language actuation, while queries and stop remain available', () => {
  const motion = [
    'walk toward red',
    'walk forward for 2 seconds',
    'stand',
    'if red is visible, walk forward, otherwise stand',
  ]
  for (const s of motion) {
    const instruction = parseInstruction(s)
    assert.throws(() => enforceDiagnosticOnly(instruction, 'learned', 'plain'), /read-only/)
    assert.throws(() => enforceDiagnosticOnly(instruction, 'baseline', 'dim'), /read-only/)
    assert.throws(() => enforceDiagnosticOnly(instruction, 'baseline', 'clutter'), /read-only/)
    assert.doesNotThrow(() => enforceDiagnosticOnly(instruction, 'baseline', 'plain'))
  }
  for (const s of ['what can you see', 'where is red', 'stop'])
    assert.doesNotThrow(() => enforceDiagnosticOnly(parseInstruction(s), 'learned', 'clutter'))
})
test('baseline may veto but never manufactures or replaces learned positions', () => {
  const red = { color: 'red' as const, forward: 1, left: 0.05, range: 1, area: 4 }
  const no: SceneReading = { markers: [], uncertain: [] }
  assert.deepEqual(conservativeLearnedReading({ markers: [red], uncertain: [] }, no).markers, [red])
  assert.deepEqual(conservativeLearnedReading(no, { markers: [red], uncertain: [] }).uncertain, ['red'])
  assert.deepEqual(
    conservativeLearnedReading(
      { markers: [red], uncertain: [] },
      { markers: [{ ...red, forward: 0.2 }], uncertain: [] },
    ).uncertain,
    ['red'],
  )
  assert.deepEqual(
    conservativeLearnedReading(
      { markers: [red], uncertain: [] },
      { markers: [{ ...red, forward: 1.01 }], uncertain: [] },
    ).markers,
    [red],
  )
})
