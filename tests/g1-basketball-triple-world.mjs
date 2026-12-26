import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import { ReciprocalWorld, verifyExchangeAssets } from '../src/arena/humanoid-reciprocal/world.ts'

const file = (name) => readFile(new URL('../public/arena/' + name, import.meta.url))
const [xml, pass, pair, bank, third, tripleBank] = await Promise.all(
  [
    'g1-basketball-pass.xml',
    'g1-basketball-pass.json',
    'g1-basketball-reciprocal.json',
    'g1-basketball-reciprocal-cases.json',
    'g1-basketball-triple.json',
    'g1-basketball-triple-cases.json',
  ].map(file),
)
const a = await verifyExchangeAssets(xml, pass, pair, bank, third, tripleBank)
assert.equal(a.bank.scenarios.length, 41)
assert.equal(a.thirdBank.scenarios.length, 41)
assert.equal(a.thirdBank.scenarios.filter((s) => !s.stress && s.seed && s.expectedTriple).length, 15)
assert.equal(a.thirdBank.scenarios.filter((s) => s.stress && s.expectedTriple).length, 5)
const old = await verifyExchangeAssets(xml, pass, pair, bank)
assert.equal(old.third, undefined)
await assert.rejects(verifyExchangeAssets(xml, pass, pair, bank, third))
const engine = await load()
const world = new ReciprocalWorld(engine, a.xml, a.pass, a.reciprocal, a.bank, a.third, a.thirdBank)
function run(scenario, mode) {
  world.reset(scenario, mode)
  for (let i = 0; i < 9000 && !world.finished; i++) world.step()
  assert.ok(world.finished)
  assert.equal(world.result.ballRespawns, 0)
  assert.equal(world.result.valid, true)
  return world.result
}
try {
  const nominal = a.bank.scenarios[0],
    triple = a.thirdBank.scenarios[0]
  const two = run(nominal, 'exchange')
  assert.equal(two.success, true)
  assert.equal(two.third, undefined)
  assert.ok(Math.abs(two.elapsedSeconds - 10.4) < 1e-8)
  const result = run(triple, 'triple')
  assert.equal(result.success, true)
  assert.equal(result.first.success, true)
  assert.equal(result.second.success, true)
  assert.equal(result.third.success, true)
  assert.deepEqual(result.first, two.first)
  assert.deepEqual(result.second, two.second)
  assert.equal(result.thirdPreparation.passed, true)
  assert.ok(Math.abs(result.elapsedSeconds - 16.0) < 1e-8)
  assert.ok(Math.abs(result.third.freeFlightS - 0.094) < 1e-8)
  assert.ok(Math.abs(result.third.exclusiveReceiverDualHoldS - 2.9) < 1e-8)
  assert.ok(Math.abs(result.third.meanFreeFlightAccelerationMps2 + 9.81) < 1e-8)
  assert.deepEqual(result.third.finalPads, [8, 8])
  assert.equal(result.third.floorContactTicks, 0)
  assert.equal(result.third.forbiddenContactTicks, 0)
  assert.equal(result.third.maxActuatorExcessNm, 0)
  assert.ok(result.third.finalPalmForcesN.every((f) => f > 0.05))
  const negative = run(triple, 'no-third-release')
  assert.equal(negative.first.success, true)
  assert.equal(negative.second.success, true)
  assert.equal(negative.third?.success ?? false, false)
  assert.equal(negative.success, false)
  const failure = a.thirdBank.scenarios.find((s) => s.stress && s.expectedExchange && !s.expectedTriple)
  assert.ok(failure)
  const stress = run(failure, 'triple')
  assert.equal(stress.first.success, true)
  assert.equal(stress.second.success, true)
  assert.equal(stress.success, false)
  assert.equal(stress.third?.success ?? false, false)
  const repeat = run(nominal, 'exchange')
  assert.deepEqual(repeat, two)
  console.log(
    JSON.stringify({
      passed: true,
      defaultExactRepeat: true,
      nominalTriple: result,
      negative,
      stress,
    }),
  )
} finally {
  world.dispose()
}
