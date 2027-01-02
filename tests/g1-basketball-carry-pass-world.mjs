import assert from 'node:assert/strict'
import { assertCarryPass, assertNoStep, assertNoRelease } from './carry-pass-checks.mjs'
import { verifyExchangeAssets } from '../src/arena/humanoid-reciprocal/world.ts'
import { readExchangeAssets, withReciprocalWorld } from './reciprocal-world.mjs'

const args = await readExchangeAssets('g1-basketball-carry.json', 'g1-basketball-carry-pass-cases.json')
const a = await verifyExchangeAssets(...args)
assert.equal(a.carryBank.scenarios.length, 41)
assert.equal(
  a.carryBank.scenarios.filter((s) => s.expectedCarry && s.expectedAcquisition && s.expectedFirst).length,
  41,
)

await withReciprocalWorld(a, 10000, (run) => {
  const nominal = a.carryBank.scenarios[0]
  const phases = new Set()
  const r = run(nominal, 'carry-pass', phases)
  assert.deepEqual([...phases], ['acquisition', 'carry', 'carry-transfer'])
  assertCarryPass(r)
  const noStep = run(nominal, 'carry-no-step')
  assertNoStep(noStep)
  const noRelease = run(nominal, 'carry-no-release')
  assertNoRelease(noRelease)
  const stress = run(
    a.carryBank.scenarios.find((s) => s.stress),
    'carry-pass',
  )
  assert.equal(stress.success, true)
  assert.equal(stress.possession.bothHandsFraction, 1)
  const defaultTwo = run(a.bank.scenarios[0], 'exchange')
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
})
