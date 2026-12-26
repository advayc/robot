import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import {
  TABLE_ASSETS,
  hashBytes,
  validateTableContract,
  type ColdContract,
  type Bank,
} from '../src/arena/table-tennis/contract'
import { TableTennisPhysics } from '../src/arena/table-tennis/physics'

test('actual browser physics core preserves qualified physical return, passive failure, and genuine held-out miss', async () => {
  const dir = 'public/arena/table-tennis',
    actorPath = process.env.TABLE_ACTOR_PATH ?? 'public/policies/unitree-g1/velocity.onnx'
  const [xml, contractBytes, bankBytes, actorBytes] = await Promise.all([
    readFile(dir + '/g1-table-tennis.xml'),
    readFile(dir + '/g1-table-tennis.json'),
    readFile(dir + '/independent-cases.json'),
    readFile(actorPath),
  ])
  for (const [b, h] of [
    [xml, TABLE_ASSETS.xml],
    [contractBytes, TABLE_ASSETS.nominal],
    [bankBytes, TABLE_ASSETS.independent],
    [actorBytes, TABLE_ASSETS.actor],
  ] as const)
    assert.equal(await hashBytes(b), h)
  const contract = JSON.parse(contractBytes.toString()) as ColdContract,
    cases = validateTableContract(contract, JSON.parse(bankBytes.toString()) as Bank)
  assert.equal(cases.length, 13)
  ort.env.wasm.numThreads = 1
  const [engine, actor] = await Promise.all([
    load(),
    ort.InferenceSession.create(new Uint8Array(actorBytes), { executionProviders: ['wasm'] }),
  ])
  const m = engine.MjModel.from_xml_string(xml.toString()),
    d = new engine.MjData(m)
  const world = new TableTennisPhysics(engine, m, d, contract, async (obs) =>
    Float32Array.from(
      (await actor.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions.data as Float32Array,
    ),
  )
  try {
    const meta = world.renderMeta()
    assert.equal(meta.fingerBodies, 14)
    assert.equal(meta.geoms.filter((x) => /^(left|right)_articulated_palm/.test(x.name)).length, 2)
    assert.equal(meta.geoms.filter((x) => /^(left|right)_hand_/.test(x.name)).length, 14)
    assert.equal(meta.physicsHz, 4000)
    assert.ok(meta.geoms.find((g) => g.name === 'table_tennis_ball')?.size[0] === 0.02)
    const rows = []
    for (const [index, passive, expected] of [
      [0, false, true],
      [0, true, false],
      [9, false, false],
    ] as const) {
      world.reset(cases[index], passive)
      const start = performance.now()
      let samples = 0
      while (!world.finished) await world.advance(80, () => samples++)
      const elapsed = (performance.now() - start) / 1000,
        result = world.result()
      assert.equal(world.tick, 12000)
      assert.equal(result.legal, expected)
      assert.equal(result.energy, true)
      assert.equal(result.retained, true)
      assert.equal(result.recovered, true)
      assert.ok(samples >= 178 && samples <= 182, `actual solver timestamp frame count ${samples}`)
      if (expected) assert.ok(Math.abs((result.outgoing ?? 0) - 0.13664390081929847) < 0.02)
      rows.push({
        index,
        passive,
        legal: result.legal,
        outgoing: result.outgoing,
        wallSeconds: elapsed,
        simSeconds: world.d.time,
        simRate: world.d.time / elapsed,
        actualPhysicsSamples: samples,
      })
    }
    console.log('actual browser-core node solver timings (not browser rendering):', JSON.stringify(rows))
  } finally {
    await actor.release()
    d.delete()
    m.delete()
  }
})
