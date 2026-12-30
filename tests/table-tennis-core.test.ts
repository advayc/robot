import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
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
      while (!world.finished)
        await world.advance(80, () => {
          samples++
          assert.ok(Math.abs(world.d.time - samples / 60) <= 0.5 / meta.physicsHz + 1e-9)
        })
      const elapsed = (performance.now() - start) / 1000,
        result = world.result()
      assert.equal(world.tick, 12000)
      assert.equal(result.legal, expected)
      assert.equal(result.energy, true)
      assert.equal(result.retained, true)
      assert.equal(result.recovered, true)
      assert.equal(samples, 180)
      if (index === 9) {
        assert.equal(result.active, true)
        assert.equal(result.strikeEpisodes, 1)
        assert.equal(result.outgoing, null)
      }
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

test('paired replay reproduces the recorded summary and rejects substituted or incomplete evidence', async (t) => {
  const source = 'reports/sports/table-tennis/direct-contract'
  const dir = await mkdtemp(join(tmpdir(), 'table-parity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const replay = () =>
    spawnSync(process.execPath, ['scripts/compare_table_return_backends.mjs', dir], { encoding: 'utf8' })
  const native = 'independent-native-same-actor.json'
  const wasm = 'independent-wasm.json'
  const bank = 'independent-cases.json'
  const summary = 'independent-parity-summary.json'
  await writeFile(join(dir, bank), await readFile(join(source, bank)))
  for (const file of [native, wasm]) {
    await writeFile(join(dir, file), gunzipSync(await readFile(join(source, file + '.gz'))))
  }
  const baseline = replay()
  assert.equal(baseline.status, 0, baseline.stderr)
  assert.deepEqual(await readFile(join(dir, summary)), await readFile(join(source, summary)))

  const n = JSON.parse(await readFile(join(dir, native), 'utf8'))
  const w = JSON.parse(await readFile(join(dir, wasm), 'utf8'))
  await writeFile(join(dir, wasm), JSON.stringify({ ...w, results: n.results }))
  assert.equal(replay().status, 1)
  for (const [file, report] of [
    [native, n],
    [wasm, w],
  ] as const) {
    delete report.results[0].active.legalReturn
    await writeFile(join(dir, file), JSON.stringify(report))
  }
  assert.equal(replay().status, 1)
})
