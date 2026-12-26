import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { verifyPolicy } from '../src/embodiments/learned-g1/world'
import { SoccerWorld, verifySoccer, type SoccerMode } from '../src/embodiments/learned-soccer/world'
test('actual calibrated soccer UI runtime independently executes every fixed neutral/pass/experimental-dribble case', async () => {
  const base = 'public/policies/unitree-g1/'
  const [raw, xml, onnx, glb, model, manifest, refRaw] = await Promise.all([
    readFile(base + 'manifest.json'),
    readFile(base + 'physics.xml'),
    readFile(base + 'velocity.onnx'),
    readFile('public/embodiments/g1.glb'),
    readFile('public/arena/g1-soccer-ground.xml'),
    readFile('public/arena/g1-soccer-ground.json'),
    readFile('reports/g1-soccer-calibrated-local-wasm.json'),
  ])
  const official = await verifyPolicy(JSON.parse(raw.toString()), xml, onnx, glb),
    plan = await verifySoccer(JSON.parse(manifest.toString()), model, official, onnx)
  await assert.rejects(
    () =>
      verifySoccer(JSON.parse(manifest.toString()), Buffer.from(model.toString() + ' '), official, onnx),
    /exact independently calibrated/,
  )
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(onnx), {
    executionProviders: ['wasm'],
  })
  const infer = async (obs: Float32Array) => {
    const y = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
    assert.deepEqual(y.dims, [1, 29])
    return y.data as Float32Array
  }
  const world = new SoccerWorld(await load(), model.toString(), plan, official, infer)
  const ref = JSON.parse(refRaw.toString())
  const cases = [ref.nominal, ...ref.heldOut]
  let shortPass = 0,
    closeDribble = 0
  try {
    for (const [i, c] of plan.cases.entries()) {
      for (const [mode, key] of [
        ['neutral', 'neutral'],
        ['short-pass', 'groundPass'],
        ['close-dribble', 'closeDribble'],
      ] as [SoccerMode, string][]) {
        world.reset(c, mode)
        for (let k = 0; k < (mode === 'close-dribble' ? 350 : 250); k++)
          assert.equal(await world.step(), true)
        const r = world.result,
          n = cases[i][key],
          expected =
            mode === 'short-pass'
              ? n.passShortGround
              : mode === 'close-dribble'
                ? n.passCloseDribble
                : false
        assert.equal(world.finished, true)
        assert.equal(world.qualified, expected, JSON.stringify({ i, mode, r, expected }))
        assert.equal(r.time, n.time)
        assert.deepEqual(r.otherContacts, n.otherContacts)
        assert.deepEqual(r.finalFeet, n.finalFeet)
        assert.equal(r.episodes.length, n.episodes.length)
        for (let j = 0; j < 3; j++) {
          assert.ok(Math.abs(r.rootDisplacement[j] - n.rootDisplacement[j]) < 1e-6)
          assert.ok(Math.abs(r.ballDisplacement[j] - n.ballDisplacement[j]) < 1e-6)
        }
        if (mode === 'short-pass' && world.qualified && i > 0) shortPass++
        if (mode === 'close-dribble' && world.qualified && i > 0) closeDribble++
        if (mode === 'neutral') assert.equal(r.ballFootTicks, 0)
        console.log(
          'SOCCER_UI',
          i,
          mode,
          world.qualified,
          r.ballDisplacement,
          r.episodes.length,
          r.otherContacts,
        )
      }
    }
    assert.equal(shortPass, 15)
    assert.equal(closeDribble, 15)
    world.reset(plan.cases[0], 'short-pass')
    const pending = world.step()
    world.cancelPendingStep()
    assert.equal(await pending, false)
    assert.equal(world.time, 0)
  } finally {
    world.dispose()
    await session.release()
  }
})
