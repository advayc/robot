import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { OfficialG1World, verifyPolicy } from '../src/embodiments/learned-g1/world'

test('official licensed actor closes the loop on training-compatible MuJoCo WASM and switches commands without reset', async () => {
  const base = 'public/policies/unitree-g1/',
    raw = JSON.parse(await readFile(base + 'manifest.json', 'utf8')),
    xml = await readFile(base + 'physics.xml'),
    weights = await readFile(base + 'velocity.onnx'),
    glb = await readFile('public/embodiments/g1.glb')
  const p = await verifyPolicy(raw, xml, weights, glb)
  await assert.rejects(() => verifyPolicy(raw, Buffer.from(xml.toString() + ' '), weights, glb), /digest/)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(weights), {
    executionProviders: ['wasm'],
  })
  const infer = async (obs: Float32Array) => {
    const y = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
    assert.deepEqual(y.dims, [1, 29])
    return y.data as Float32Array
  }
  const world = new OfficialG1World(await load(), xml.toString(), p, infer)
  const native = JSON.parse(await readFile('reports/g1-official-velocity-native.json', 'utf8'))
  const wasm = JSON.parse(await readFile('reports/g1-official-velocity-wasm.json', 'utf8'))
  try {
    for (const cmd of p.commands) {
      world.reset()
      let vx = 0,
        vy = 0,
        w = 0,
        n = 0
      for (let i = 0; i < 400; i++) {
        await world.step(cmd)
        assert.ok(Math.abs(world.time - (i + 1) * 0.02) < 1e-9)
        if (i >= 200) {
          vx += world.telemetry.velocity[0]
          vy += world.telemetry.velocity[1]
          w += world.telemetry.yawRate
          n++
        }
      }
      const ref = native.results.find((r: any) =>
        r.command.every((x: number, i: number) => Math.abs(x - cmd.target[i]) < 1e-6),
      )
      assert.ok(ref && !ref.fell)
      assert.ok(Math.abs(vx / n - ref.achievedBodyVelocity[0]) < 0.0001)
      assert.ok(Math.abs(vy / n - ref.achievedBodyVelocity[1]) < 0.0001)
      assert.ok(Math.abs(w / n - ref.achievedBodyVelocity[3]) < 0.0001)
      assert.ok(world.telemetry.forceRatio <= 1)
      if (cmd.id !== 'stand') assert.ok(world.telemetry.swings.every((x) => x > 5))
    }
    assert.equal(wasm.length, 6)
    const transitions = JSON.parse(
      await readFile('reports/g1-official-velocity-transitions.json', 'utf8'),
    )
    for (const sequence of transitions) {
      world.reset()
      let elapsed = 0
      for (const stage of sequence) {
        const cmd = p.commands.find((c) =>
          c.target.every((x, i) => Math.abs(x - stage.command[i]) < 1e-6),
        )!
        for (let i = 0; i < Math.round(stage.duration / 0.02); i++) {
          await world.step(cmd)
        }
        elapsed += stage.duration
        assert.ok(Math.abs(world.time - elapsed) < 1e-9)
        assert.ok(world.telemetry.peakTilt < 0.18 && world.telemetry.forceRatio <= 1)
      }
      assert.ok(Math.hypot(...world.telemetry.velocity.slice(0, 2)) < 0.05)
    }
  } finally {
    world.dispose()
    await session.release()
  }
})
