import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { G1World, validateG1Spec } from '../src/embodiments/g1'
import { validateG1StepPlan, validateG1TwoStepPlan } from '../src/embodiments/g1-step'

test('two consecutive G1 steps match native physics in real WASM, with no reset between steps', async () => {
  const p = 'public/embodiments/g1'
  const spec = validateG1Spec(JSON.parse(await readFile(p + '.json', 'utf8')))
  const xml = await readFile(p + '.xml', 'utf8'),
    f = await readFile(p + '-forward-step.json'),
    c = await readFile(p + '-two-step.json')
  const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
  assert.equal(digest(xml), spec.xmlSha256)
  assert.equal(digest(f), spec.scriptedStepSha256)
  assert.equal(digest(c), spec.scriptedChainSha256)
  const first = validateG1StepPlan(JSON.parse(f.toString()), spec)
  const chain = validateG1TwoStepPlan(JSON.parse(c.toString()), spec, first)
  const native = JSON.parse(await readFile('reports/g1-two-step-validation.json', 'utf8'))
  assert.equal(native.length, 8)
  assert.ok(native.every((r: any) => r.passed && r.noResetBetweenSteps))
  const e = await load()
  const w = new G1World(e, xml, spec)
  try {
    for (const side of ['right', 'left', 'right'] as const) {
      const reference = native.find((r: any) => r.initialSwing === side && r.perturb === null)
      let n = 0,
        last = 0
      for (const _ of w.scriptedTwoSteps(first, chain, side)) {
        n++
        assert.ok(Math.abs(w.time - last - w.dt) < 1e-9)
        last = w.time
        if (n === 4395) {
          assert.equal(w.stepTelemetry?.stepIndex, 1)
          assert.equal(w.padContacts, 8)
          assert.ok(
            Math.abs(w.stepTelemetry!.rootAdvance - reference.first.rootDisplacementM[0]) < 0.0001,
          )
        }
      }
      const result = w.stepTelemetry!
      assert.equal(n, 8730)
      assert.equal(result.stepIndex, 2)
      assert.equal(result.stepCount, 2)
      assert.ok(Math.abs(w.time - 17.46) < 1e-10)
      assert.ok(Math.abs(result.totalRootAdvance - reference.totalDisplacementM[0]) < 0.0001)
      assert.ok(
        Math.abs(result.footAdvance - reference.second.footDisplacementsM[result.side][0]) < 0.0001,
      )
      assert.ok(Math.abs(result.swingClearance - reference.second.maxSwingFullSoleClearanceM) < 0.0001)
      assert.ok(result.supportedLiftSeconds > 0.31)
      assert.equal(w.padContacts, 8)
      assert.equal(w.footContacts, 2)
      assert.throws(() => w.scriptedTwoSteps(first, chain, side).next(), /reset/i)
      assert.throws(() => w.scriptedStep(first, side).next(), /reset/i)
      console.log('chain', side, JSON.stringify(result))
      w.reset()
      assert.equal(w.time, 0)
    }
    const wrong = { ...chain, firstPlanSha256: '0'.repeat(64) }
    assert.throws(() => w.scriptedTwoSteps(first, wrong, 'right').next(), /identity/i)
    assert.equal(w.time, 0)
  } finally {
    w.dispose()
  }
})
