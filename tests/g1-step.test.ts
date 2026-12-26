import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { G1World, validateG1Spec } from '../src/embodiments/g1'
import { validateG1StepPlan } from '../src/embodiments/g1-step'

test('exact G1 scripted one-step trajectory matches native right/left evidence in MuJoCo WASM and requires reset', async () => {
  const p = 'public/embodiments/g1'
  const spec = validateG1Spec(JSON.parse(await readFile(p + '.json', 'utf8')))
  const bytes = await readFile(p + '-forward-step.json')
  assert.equal(createHash('sha256').update(bytes).digest('hex'), spec.scriptedStepSha256)
  const xml = await readFile(p + '.xml', 'utf8')
  assert.equal(createHash('sha256').update(xml).digest('hex'), spec.xmlSha256)
  const plan = validateG1StepPlan(JSON.parse(bytes.toString('utf8')), spec)
  const engine = await load()
  const native = JSON.parse(await readFile('reports/g1-step-validation.json', 'utf8'))
  assert.equal(native.length, 8)
  assert.ok(native.every((r: any) => r.passed))
  const w = new G1World(engine, xml, spec)
  try {
    for (const side of ['right', 'left', 'right'] as const) {
      assert.equal(w.time, 0)
      let count = 0
      for (const _ of w.scriptedStep(plan, side)) count++
      assert.equal(count, 4395)
      assert.ok(Math.abs(w.time - 8.79) < 1e-10)
      const result = w.stepTelemetry!,
        reference = native.find((r: any) => r.side === side && r.perturb === null)
      assert.ok(Math.abs(result.rootAdvance - reference.rootDisplacementM[0]) < 0.0001)
      assert.ok(Math.abs(result.footAdvance - reference.footDisplacementsM[side][0]) < 0.0001)
      assert.ok(Math.abs(result.swingClearance - reference.maxSwingFullSoleClearanceM) < 0.0001)
      assert.ok(result.supportedLiftSeconds >= 0.37 && result.supportedLiftSeconds <= 0.39)
      assert.ok(result.peakTilt < 0.07)
      assert.equal(w.padContacts, 8)
      assert.equal(w.footContacts, 2)
      assert.throws(() => w.scriptedStep(plan, side).next(), /reset/i)
      assert.throws(() => w.move('stand').next(), /reset/i)
      console.log(side, JSON.stringify(result))
      w.reset()
      assert.equal(w.stepTelemetry, undefined)
    }
    const wrong = { ...plan, actuatorNames: [...plan.actuatorNames].reverse() }
    assert.throws(() => w.scriptedStep(wrong, 'right').next(), /order/)
    assert.equal(w.time, 0)
  } finally {
    w.dispose()
  }
})
