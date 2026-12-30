import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { verifyExchangeAssets } from '../src/arena/humanoid-reciprocal/world'

const file = (name: string) => readFileSync('public/arena/g1-basketball-' + name)
const base = [
  file('pass.xml'),
  file('pass.json'),
  file('reciprocal.json'),
  file('reciprocal-cases.json'),
] as const
const triple = [file('triple.json'), file('triple-cases.json')] as const
const carry = [file('carry.json'), file('carry-pass-cases.json')] as const
const assets = [...base, ...triple, ...carry] as const

test('exchange accepts omitted pairs and rejects incomplete or malformed pairs', async () => {
  const basic = await verifyExchangeAssets(...base)
  assert.equal(basic.third, undefined)
  assert.equal(basic.carryPlan, undefined)
  const acquired = await verifyExchangeAssets(...base, undefined, undefined, ...carry)
  assert.equal(acquired.thirdBank, undefined)
  assert.equal(acquired.carryBank?.scenarios.length, 41)
  for (const index of [4, 5, 6, 7] as const) {
    const args: Parameters<typeof verifyExchangeAssets> = [...assets]
    args[index] = undefined
    await assert.rejects(verifyExchangeAssets(...args), /paired optional/)
    for (const json of ['null', 'false', '0', '""', '[]']) {
      args[index] = Buffer.from(json)
      await assert.rejects(
        verifyExchangeAssets(...args),
        /JSON object/,
        `argument ${index + 1} = ${json}`,
      )
    }
  }
})

test('all three exchange banks enforce the seeded reset contract', async () => {
  for (const [index, error] of [
    [3, /finite seeded initial state/],
    [5, /finite third transfer seeded initial state/],
    [7, /qualified finite acquired reset/],
  ] as const) {
    const args: Parameters<typeof verifyExchangeAssets> = [...assets]
    const bank = JSON.parse(assets[index].toString())
    const scenario = bank.scenarios[1]
    for (const changes of [
      { reset: { ...scenario.reset, qpos: scenario.reset.qpos.slice(1) } },
      { senderTimingJitterS: [0, -0.016] },
      { seed: 0.5 },
    ]) {
      bank.scenarios[1] = { ...scenario, ...changes }
      args[index] = Buffer.from(JSON.stringify(bank))
      await assert.rejects(verifyExchangeAssets(...args), error)
    }
  }
})
