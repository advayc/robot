import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { verifyPolicy } from '../src/embodiments/learned-g1/world'
import { FoamDefenseWorld, verifyFoamDefense } from '../src/embodiments/learned-dodgeball/world'

test('official learned G1 voluntarily clears passive foam dodgeball lane with real native/WASM contact parity', async () => {
  const base = 'public/policies/unitree-g1/'
  const raw = JSON.parse(await readFile(base + 'manifest.json', 'utf8')),
    physics = await readFile(base + 'physics.xml'),
    onnx = await readFile(base + 'velocity.onnx'),
    glb = await readFile('public/embodiments/g1.glb')
  const official = await verifyPolicy(raw, physics, onnx, glb)
  const xml = await readFile('public/arena/g1-foam-dodgeball-defense.xml'),
    defense = JSON.parse(await readFile('public/arena/g1-foam-dodgeball-defense.json', 'utf8'))
  const plan = await verifyFoamDefense(defense, xml, official, onnx)
  await assert.rejects(
    () => verifyFoamDefense(defense, Buffer.from(xml.toString() + ' '), official, onnx),
    /digests/,
  )
  const native = JSON.parse(await readFile('reports/g1-foam-dodgeball-avoidance-native.json', 'utf8'))
  assert.equal(native.passCount, 8)
  assert.equal(native.matchedNeutralContactCount, 5)
  assert.equal(native.parkedBallQposMaxDifferenceMOrRad, 0)
  assert.ok(native.perturbedTrials.every((r: any) => r.passed))
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(onnx), {
    executionProviders: ['wasm'],
  })
  const infer = async (obs: Float32Array) => {
    const y = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
    assert.deepEqual(y.dims, [1, 29])
    return y.data as Float32Array
  }
  const world = new FoamDefenseWorld(await load(), xml.toString(), plan, official, infer)
  try {
    let baselineContacts = 0,
      avoids = 0
    for (const [i, c] of plan.scenarios.entries()) {
      for (const move of [false, true]) {
        world.reset(c, move)
        const launch = world.launchState
        assert.deepEqual(launch.position, [c.startX, c.laneY, 0.0889])
        assert.deepEqual(launch.velocity, [-c.rollSpeed, 0, 0])
        for (let tick = 0; tick < 250; tick++) {
          assert.equal(await world.step(), true)
          assert.ok(Math.abs(world.time - (tick + 1) * 0.02) < 1e-9)
        }
        assert.deepEqual(world.launchState, launch)
        const result = world.result,
          ref = move ? native.cases[i].voluntary : native.cases[i].neutral
        assert.equal(result.time, 5)
        assert.ok(world.finished)
        assert.equal(result.ballRobotContactTicks > 0, ref.ballRobotContactTicks > 0)
        assert.ok(Math.abs(result.ballRobotContactTicks - ref.ballRobotContactTicks) < 3)
        assert.equal(result.ballCrossedPassiveLane, ref.ballCrossedPassiveLane)
        for (let j = 0; j < 3; j++) {
          assert.ok(Math.abs(result.rootDisplacement[j] - ref.rootDisplacement[j]) < 0.003)
          assert.ok(Math.abs(result.ballDisplacement[j] - ref.ballDisplacement[j]) < 0.01)
        }
        assert.deepEqual(result.finalFootContacts, [true, true])
        assert.ok(result.forceRatio <= 1)
        if (move) {
          assert.ok(world.qualified)
          avoids++
        } else if (result.ballRobotContactTicks > 0) baselineContacts++
        console.log(
          'FOAM_WASM',
          JSON.stringify({ case: i, voluntary: move, qualified: move && world.qualified, ...result }),
        )
      }
    }
    assert.equal(baselineContacts, 5)
    assert.equal(avoids, 8)
    for (const [i, c] of plan.perturbations.entries()) {
      world.reset(c, true)
      for (let j = 0; j < 250; j++) await world.step()
      assert.ok(world.qualified)
      const r = world.result,
        ref = native.perturbedTrials[i].voluntary
      assert.ok(Math.abs(r.rootDisplacement[1] - ref.rootDisplacement[1]) < 0.003)
      console.log('FOAM_WASM_PERTURBED', JSON.stringify({ case: i, qualified: world.qualified, ...r }))
    }
  } finally {
    world.dispose()
    await session.release()
  }
})
