import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import {
  ASSETS,
  validateContract,
  type Contract,
  type RenderMeta,
} from '../src/arena/side-on-badminton/contract'
import { createSideOnPhysics } from '../src/arena/side-on-badminton/physics.js'
const base = 'public/arena/side-on-badminton/',
  raw = readFileSync(base + 'g1-side-on-badminton.json'),
  contract = JSON.parse(raw.toString()) as Contract,
  hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
test('exact physical side-on user controls expose all 13 measured cases without expected score inputs', () => {
  assert.equal(hash(raw), ASSETS.contract)
  const cases = validateContract(contract)
  assert.equal(cases.length, 13)
  assert.ok(cases.every((x) => !('legalReturn' in x) && !('trace' in x)))
  assert.throws(() => validateContract({ ...contract, physicsDt: 0.002 }))
  assert.equal(hash(readFileSync(base + 'g1-side-on-badminton.xml')), ASSETS.xml)
})
test('actual incremental shared worker matches locked nominal, passive and independent miss physics', async () => {
  ort.env.wasm.numThreads = 1
  const actorBytes = readFileSync('public/policies/unitree-g1/velocity.onnx')
  assert.equal(hash(actorBytes), ASSETS.actor)
  const [engine, actor] = await Promise.all([
    load(),
    ort.InferenceSession.create(new Uint8Array(actorBytes), { executionProviders: ['wasm'] }),
  ])
  const m = engine.MjModel.from_xml_string(readFileSync(base + 'g1-side-on-badminton.xml', 'utf8')),
    d = new engine.MjData(m),
    phys = createSideOnPhysics(engine, m, d, contract, actor, ort)
  const evidence = 'reports/sports/badminton-learning/side-on/'
  const nom = JSON.parse(readFileSync(evidence + 'wasm-nominal.json', 'utf8')).results[0],
    ind = JSON.parse(gunzipSync(readFileSync(evidence + 'wasm-bank.json.gz')).toString()).results
  try {
    const meta = phys.renderMeta() as RenderMeta
    assert.equal(meta.fingerBodies, 14)
    assert.equal(meta.physicsHz, 2000)
    assert.equal(meta.geoms.filter((g) => g.name.startsWith('racket_rim_')).length, 24)
    assert.ok(meta.geoms.some((g) => g.name === 'shuttle_skirt' && g.vertices?.length))
    for (const c of [
      { case: contract.nominal, label: 'active', expected: nom.active },
      { case: contract.nominal, label: 'passive', expected: nom.passive },
      { case: contract.cases[3], label: 'active', expected: ind[3].active },
    ]) {
      const start = performance.now()
      const generator = phys.run(c.case, c.label)
      let count = 0,
        step
      do {
        step = await generator.next()
        if (!step.done) {
          count++
          assert.ok(Math.abs(d.time - count / 60) <= 0.000251)
        }
      } while (!step.done)
      assert.equal(count, 180)
      assert.deepEqual(step.value, c.expected)
      console.log(
        'Measured actual worker-core ratio',
        (3 / ((performance.now() - start) / 1000)).toFixed(3),
        'x',
        c.case.index,
        c.label,
      )
    }
  } finally {
    await actor.release()
    phys.close()
  }
})
