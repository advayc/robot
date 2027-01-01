import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import { ReciprocalWorld } from '../src/arena/humanoid-reciprocal/world.ts'

export function readExchangeAssets(...extra) {
  const files = [
    'g1-basketball-pass.xml',
    'g1-basketball-pass.json',
    'g1-basketball-reciprocal.json',
    'g1-basketball-reciprocal-cases.json',
    'g1-basketball-triple.json',
    'g1-basketball-triple-cases.json',
    ...extra,
  ]
  return Promise.all(files.map((name) => readFile(new URL('../public/arena/' + name, import.meta.url))))
}

export async function withReciprocalWorld(assets, stepLimit, check) {
  const { xml, pass, reciprocal, bank, third, thirdBank, carryPlan, carryBank } = assets
  const world = new ReciprocalWorld(
    await load(),
    xml,
    pass,
    reciprocal,
    bank,
    third,
    thirdBank,
    carryPlan,
    carryBank,
  )
  function run(scenario, mode, phases) {
    world.reset(scenario, mode)
    for (let i = 0; i < stepLimit && !world.finished; i++) {
      phases?.add(world.phase)
      world.step()
    }
    assert.ok(world.finished)
    assert.equal(world.result.ballRespawns, 0)
    assert.equal(world.result.valid, true)
    return world.result
  }
  try {
    await check(run)
  } finally {
    world.dispose()
  }
}
