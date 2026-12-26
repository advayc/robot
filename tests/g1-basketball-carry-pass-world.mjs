import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import { ReciprocalWorld, verifyExchangeAssets } from '../src/arena/humanoid-reciprocal/world.ts'
const file = (name) => readFile(new URL('../public/arena/' + name, import.meta.url))
const args = await Promise.all(
  [
    'g1-basketball-pass.xml',
    'g1-basketball-pass.json',
    'g1-basketball-reciprocal.json',
    'g1-basketball-reciprocal-cases.json',
    'g1-basketball-triple.json',
    'g1-basketball-triple-cases.json',
    'g1-basketball-carry.json',
    'g1-basketball-carry-pass-cases.json',
  ].map(file),
)
const a = await verifyExchangeAssets(...args)
assert.equal(a.carryBank.scenarios.length, 41)
assert.equal(
  a.carryBank.scenarios.filter((s) => s.expectedCarry && s.expectedAcquisition && s.expectedFirst).length,
  41,
)
const engine = await load()
const world = new ReciprocalWorld(
  engine,
  a.xml,
  a.pass,
  a.reciprocal,
  a.bank,
  a.third,
  a.thirdBank,
  a.carryPlan,
  a.carryBank,
)
function run(scenario, mode) {
  world.reset(scenario, mode)
  const phases = new Set()
  for (let i = 0; i < 10000 && !world.finished; i++) {
    phases.add(world.phase)
    world.step()
  }
  assert.ok(world.finished)
  assert.equal(world.result.valid, true)
  assert.equal(world.result.ballRespawns, 0)
  return { result: world.result, phases: [...phases] }
}
try {
  const nominal = a.carryBank.scenarios[0]
  const full = run(nominal, 'carry-pass')
  assert.deepEqual(full.phases, ['acquisition', 'carry', 'carry-transfer'])
  const r = full.result
  assert.equal(r.success, true)
  assert.equal(r.acquisition.success, true)
  assert.equal(r.acquisition.bilateralLoadedGroundedFractionLast200ms, 1)
  assert.ok(r.acquisition.finalPalmForcesN.every((f) => f > 3.9))
  assert.deepEqual(r.acquisition.finalPads, [8, 8])
  assert.equal(r.possession.success, true)
  assert.equal(r.possession.bothHandsFraction, 1)
  assert.equal(r.possession.ticks, 6300)
  assert.ok(Math.abs(r.possession.swingFootAdvanceM - 0.05251544127662516) < 1e-6)
  assert.ok(Math.abs(r.possession.supportedSwingS - 0.31) < 1e-9)
  assert.ok(Math.abs(r.possession.ballAdvanceM - 0.03779906755975243) < 1e-6)
  assert.deepEqual(r.possession.finalPads, [8, 8])
  assert.equal(
    r.possession.floorTicks + r.possession.forbiddenTicks + r.possession.receiverContactTicks,
    0,
  )
  assert.equal(r.first.success, true)
  assert.ok(Math.abs(r.first.startTimeS - 13.2) < 1e-8)
  assert.ok(Math.abs(r.first.freeFlightS - 0.056) < 1e-8)
  assert.ok(Math.abs(r.first.exclusiveReceiverDualHoldS - 2.834) < 1e-8)
  assert.deepEqual(r.first.finalPads, [8, 8])
  assert.equal(r.first.floorContactTicks + r.first.forbiddenContactTicks, 0)
  assert.equal(r.first.maxActuatorExcessNm, 0)
  assert.ok(Math.abs(r.elapsedSeconds - 18) < 1e-8)
  const noStep = run(nominal, 'carry-no-step').result
  assert.equal(noStep.acquisition.success, true)
  assert.equal(noStep.possession.success, false)
  assert.equal(noStep.possession.bothHandsFraction, 1)
  assert.ok(Math.abs(noStep.possession.swingFootAdvanceM) < 0.001)
  assert.equal(noStep.first, undefined)
  assert.equal(noStep.success, false)
  const noRelease = run(nominal, 'carry-no-release').result
  assert.equal(noRelease.acquisition.success, true)
  assert.equal(noRelease.possession.success, true)
  assert.equal(noRelease.first.success, false)
  assert.equal(noRelease.success, false)
  const stress = run(
    a.carryBank.scenarios.find((s) => s.stress),
    'carry-pass',
  ).result
  assert.equal(stress.success, true)
  assert.equal(stress.possession.bothHandsFraction, 1)
  const defaultTwo = run(a.bank.scenarios[0], 'exchange').result
  assert.equal(defaultTwo.success, true)
  assert.equal(defaultTwo.acquisition, undefined)
  assert.equal(defaultTwo.possession, undefined)
  assert.ok(Math.abs(defaultTwo.elapsedSeconds - 10.4) < 1e-8)
  console.log(
    JSON.stringify({
      passed: true,
      actualWorld: 'MuJoCo WASM',
      nominal: r,
      noStep,
      noRelease,
      stress,
      defaultTwo,
    }),
  )
} finally {
  world.dispose()
}
