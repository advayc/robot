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
import { createSideOnPhysics, predictForehand } from '../src/arena/side-on-badminton/physics.js'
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

test('forehand steering adapts to the incoming lob even with the same racket face', () => {
  const near = predictForehand([0.485, -0.51, 0.67, 0.78])
  const far = predictForehand([0.485, -0.51, 0.74, 0.82])
  assert.ok(near.yaw - far.yaw > 0.04)
  assert.ok(near.lead > far.lead)
})

test('the live guard returns every feed, retains the racket and stabilizes the shuttle', async () => {
  ort.env.wasm.numThreads = 1
  const [engine, actor] = await Promise.all([
    load(),
    ort.InferenceSession.create(
      new Uint8Array(readFileSync('public/policies/unitree-g1/velocity.onnx')),
      { executionProviders: ['wasm'] },
    ),
  ])
  const m = engine.MjModel.from_xml_string(readFileSync(base + 'g1-side-on-badminton.xml', 'utf8'))
  const d = new engine.MjData(m)
  const phys = createSideOnPhysics(engine, m, d, contract, actor, ort)
  const face = 3 * engine.mj_name2id(m, 5, 'racket_face')
  const hip = 3 * engine.mj_name2id(m, 5, 'right_hip_collision')
  const handle = 3 * engine.mj_name2id(m, 5, 'racket_handle')
  try {
    let makes = 0
    for (const feed of validateContract(contract)) {
      const prepared = await phys.prepare(feed)
      phys.reset(prepared)
      assert.ok(d.geom_xpos[face + 2] > 0.95, 'racket begins raised')
      assert.ok(
        Math.hypot(...[0, 1, 2].map((i) => d.geom_xpos[handle + i] - d.geom_xpos[hip + i])) > 0.13,
        'handle clears hip',
      )
      assert.deepEqual(Array.from(d.qpos.slice(57)), feed.coldShuttleQpos)
      const attempt = async (hz: number) => {
        const run = phys.run(prepared, 'active', hz)
        let frames = 0
        for (;;) {
          const step = await run.next()
          if (step.done) {
            assert.equal(frames, 3 * hz)
            return step.value
          }
          if (feed.index === 'nominal' && d.time > 0.55 && d.time < 1.45) {
            // Compare actual cork direction (-Z in the free joint) with flight.
            // Slow flight near the apex permits some lag, never a second flip.
            const [w, x, y, z] = d.qpos.slice(60, 64)
            const [vx, vy, vz] = d.qvel.slice(55, 58)
            const dot = -(
              2 * (x * z + w * y) * vx +
              2 * (y * z - w * x) * vy +
              (1 - 2 * (x * x + y * y)) * vz
            )
            const alignment = dot / Math.hypot(vx, vy, vz)
            assert.ok(alignment > (d.time > 1.29 ? 0.99 : 0.5), 'shuttle tumbled at ' + d.time)
          }
          frames++
        }
      }
      const r = await attempt(60)
      assert.ok(r.retainedGrip && r.recovered && r.actualImpactPassivity)
      assert.equal(r.longestGripSeconds, 3)
      assert.ok(r.maxGripDriftM < 0.02)
      assert.equal(r.impactEpisodes, 1)
      if (feed.index === 'nominal') {
        assert.ok(r.legalReturn)
        assert.ok(
          r.clearanceM !== null && r.clearanceM > 0.2,
          'forehand lifts the standard feed clear of the net',
        )
        assert.deepEqual(r, await attempt(120), 'half speed must preserve every contact')
      } else if (r.legalReturn) makes++
    }
    assert.equal(makes, 12, 'correct the handle angle across all changing lobs')

    // Rotate the measured handle by 0.12 radians before warmup. This used to
    // catch the net or leave the robot walking forward after a successful hit.
    const rotated = structuredClone(contract.nominal)
    const q = rotated.initialMeasuredMovingGripState.qpos
    const [w, x, y, z] = q.slice(-4)
    const a = Math.cos(0.06),
      b = Math.sin(0.06)
    q.splice(-4, 4, w * a - x * b, x * a + w * b, y * a + z * b, z * a - y * b)
    rotated.coldShuttleQpos[1] += 0.02
    const run = phys.run(await phys.prepare(rotated), 'active')
    let step
    do step = await run.next()
    while (!step.done)
    assert.ok(step.value.legalReturn && step.value.recovered)
    assert.ok(step.value.maxGripDriftM < 0.02)
    assert.ok(Math.hypot(...d.qvel.slice(0, 3)) < 0.1, 'settled back into guard')
  } finally {
    phys.close()
    await actor.release()
  }
})
