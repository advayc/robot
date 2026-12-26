import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
import { OfficialTeacherCourt, verifyTeacher } from '../src/volleyball-reference/official-teacher-court'
test('frozen Apache-licensed official G1 teacher on expanded court has actual identical zero-residual native/WASM behavior', async () => {
  const dir = process.env.G1_POLICY_DIR || 'public/policies/unitree-g1'
  const base = readFileSync(dir + '/physics.xml'),
    actor = readFileSync(dir + '/velocity.onnx'),
    policy = JSON.parse(readFileSync(dir + '/manifest.json', 'utf8'))
  const court = readFileSync('reports/volleyball/learned-base/court.xml'),
    report = JSON.parse(readFileSync('reports/volleyball/learned-base/report.json', 'utf8'))
  await verifyTeacher(policy, base, actor, court, report)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(actor), {
    executionProviders: ['wasm'],
  })
  const infer = async (obs: Float32Array) => {
    const a = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
    assert.deepEqual(a.dims, [1, 29])
    return a.data as Float32Array
  }
  const engine = await load(),
    original = new OfficialTeacherCourt(engine, base.toString(), policy, infer),
    expanded = new OfficialTeacherCourt(engine, court.toString(), policy, infer)
  try {
    for (const n of report.nativeBaseline) {
      original.reset()
      expanded.reset()
      for (let i = 0; i < 400; i++) {
        const a = await original.step(n.command),
          b = await expanded.step(n.command, new Float32Array(29))
        assert.deepEqual(a.obs, b.obs)
        assert.deepEqual(a.applied, b.applied)
        assert.deepEqual([...original.d.qpos], [...expanded.d.qpos.slice(0, 36)])
      }
      assert.ok(expanded.minHeight > 0.65 && expanded.peakTilt < 0.2 && expanded.forceFraction <= 1)
      assert.ok(
        Array.from(expanded.d.qpos.slice(0, 36) as Float64Array).every(
          (v, i) => Math.abs(v - n.expanded.endQpos[i]) < 1e-4,
        ),
      )
    }
    const probe = report.handContactProbe.trials.find(
      (x: { initialOverlap: boolean; actualOriginalHandTouch: boolean }) =>
        !x.initialOverlap && x.actualOriginalHandTouch,
    )
    expanded.resetProbe(report.handContactProbe.settledReset, probe.resetOffsetM, probe.resetVelocityMps)
    for (let i = 0; i < 50; i++) await expanded.step([0, 0, 0])
    assert.equal(expanded.contacts.right_hand_collision, probe.firstContacts.right_hand_collision)
    assert.equal(expanded.contacts.floor, probe.firstContacts.floor)
    console.log(
      JSON.stringify({
        hand: expanded.contacts,
        minHeight: expanded.minHeight,
        peakTilt: expanded.peakTilt,
      }),
    )
  } finally {
    original.dispose()
    expanded.dispose()
    await session.release()
  }
})
