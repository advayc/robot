import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  observationFor,
  parseLocomotionManifest,
  validateControls,
  verifyCompatibility,
} from '../src/model/locomotion-contract'
import { ContinuousMotion } from '../src/sim/continuous'
import type { World } from '../src/sim/physics'

const spec = () =>
  parseLocomotionManifest({
    schemaVersion: 1,
    kind: 'robot-locomotion-policy',
    robot: 'quad4',
    modelSha256: 'a'.repeat(64),
    onnxSha256: 'b'.repeat(64),
    modelFile: 'fixture.onnx',
    nq: 11,
    nv: 10,
    nu: 4,
    jointNames: ['j1', 'j2', 'j3', 'j4'],
    qposIndices: [8, 7, 9, 10],
    dofIndices: [7, 6, 8, 9],
    neutralHeight: 0.1,
    neutralControls: [0, 0, 0, 0],
    actionScales: [0.5, 0.5, 0.5, 0.5],
    controlMin: [-1, -1, -1, -1],
    controlMax: [1, 1, 1, 1],
    controlIntervalSteps: 8,
    timestep: 0.0025,
    period: 0.5,
    speedScale: 0.5,
    observationSize: 23,
    inputName: 'observation',
    outputName: 'controls',
    commandLimits: [0.5, 0.25, 1],
    recommendedCommand: [0.5, 0, 0],
    supportedSkills: [],
    validation: { qualified: false, episodes: 0, summary: 'Unit test fixture, not a trained model' },
  })

function fakeWorld() {
  const raw = {
    kind: 'quad',
    m: {
      nq: 11,
      nv: 10,
      nu: 4,
      actuator_trnid: [2, 0, 1, 0, 3, 0, 4, 0],
      jnt_qposadr: [0, 7, 8, 9, 10],
      jnt_dofadr: [0, 6, 7, 8, 9],
      actuator_ctrllimited: [1, 1, 1, 1],
      actuator_ctrlrange: [-1, 1, -1, 1, -1, 1, -1, 1],
    },
    dt: 0.0025,
    jointNames: ['j1', 'j2', 'j3', 'j4'],
    neutral: new Float64Array(4),
    ctrl: new Float64Array(4),
    d: { qpos: new Float64Array([0, 0, 0.1, 1, 0, 0, 0, 0, 0, 0, 0]), qvel: new Float64Array(10) },
    steps: 0,
    get time() {
      return this.steps * this.dt
    },
    fallen: false,
    modelFingerprint: async () => 'a'.repeat(64),
  }
  return raw as unknown as World
}

test('manifest rejects malformed checksums, wrong tensor size, duplicate actuator addresses, and false qualifications', () => {
  const m = spec()
  for (const patch of [
    { onnxSha256: 'abcd' },
    { observationSize: 99 },
    { qposIndices: [7, 7, 8, 9] },
    { supportedSkills: ['forward'] },
    { validation: { qualified: true, episodes: 12, summary: 'No skills' } },
    { controlIntervalSteps: 1000 },
    { commandLimits: [0, 0, 0] },
    { robot: 'arms' },
  ])
    assert.throws(() => parseLocomotionManifest({ ...m, ...patch }), /Invalid locomotion manifest/)
  const qualified = parseLocomotionManifest({
    ...m,
    validation: { qualified: true, episodes: 1, summary: 'Forward' },
    supportedSkills: ['forward'],
  })
  assert.throws(
    () => parseLocomotionManifest({ ...qualified, supportedSkills: ['jump'] }),
    /supportedSkills/,
  )
})

test('observation matches the Python layout including actuator order, local velocity, and phase', () => {
  const m = spec()
  const r = Math.SQRT1_2
  const q = [2, 3, 0.15, r, 0, 0, r, 0.1, -0.25, 0.3, -0.05]
  const v = [0.3, 0.4, -0.5, 3, -6, 1.5, 4, 8, -10, 2]
  const obs = observationFor(m, q, v, [0.25, -0.125, 0.6], 0.125)
  const want = [
    0.5, 0, 0, -1, 0.8, -0.6, -1, 1, -2, 0.5, -0.5, 0.2, 0.6, -0.1, 0.8, 0.4, -1, 0.2, 0.5, -0.25, 0.3, 1,
    0,
  ]
  assert.equal(obs.length, want.length)
  want.forEach((x, i) => assert.ok(Math.abs(x - obs[i]) < 1e-6, i + ': ' + obs[i] + ' != ' + x))
  assert.throws(() => observationFor(m, q, v, [2, 0, 0], 0), /Invalid/)
  assert.throws(
    () =>
      observationFor(
        m,
        q,
        v.map(() => NaN),
        [0, 0, 0],
        0,
      ),
    /non-finite/,
  )
})

test('compatibility binds the body, joint order, actuator limits, and exact XML digest', async () => {
  const w = fakeWorld()
  await verifyCompatibility(w, spec())
  await assert.rejects(
    verifyCompatibility(w, { ...spec(), modelSha256: 'c'.repeat(64) }),
    /different MuJoCo/,
  )
  await assert.rejects(
    verifyCompatibility(w, { ...spec(), jointNames: ['j2', 'j1', 'j3', 'j4'] }),
    /different robot/,
  )
  await assert.rejects(
    verifyCompatibility(w, { ...spec(), controlMin: [-2, -1, -1, -1] }),
    /actuator ordering/,
  )
})

test('continuous controller never silently normalizes invalid physical targets', () => {
  const m = spec()
  assert.deepEqual(validateControls(m, new Float32Array(4), [1, 4]), new Float32Array(4))
  for (const controls of [
    new Float64Array(4),
    new Float32Array(3),
    Float32Array.from([NaN, 0, 0, 0]),
    Float32Array.from([2, 0, 0, 0]),
  ])
    assert.throws(() => validateControls(m, controls, [1, 4]))
  assert.throws(() => validateControls(m, new Float32Array(4), [4, 1]))
})

test('one policy inference per decimation, live feedback read for every update; cancel before actuator write', async () => {
  const w = fakeWorld(),
    m = spec()
  const observations: Float32Array[] = []
  const io = {
    play: async (frames: Generator<string>) => {
      for (const label of frames) {
        assert.equal(label, 'test fixture')
        assert.equal(w.ctrl[0], (Math.floor(w.steps / 8) + 1) / 8)
        w.steps++
        w.d.qvel[0] += 0.001
      }
    },
  }
  const ctrl = {
    manifest: m,
    predict: async (obs: Float32Array) => {
      observations.push(obs)
      return Float32Array.from([observations.length / 8, 0, 0, 0])
    },
    label: () => 'test fixture',
  }
  await new ContinuousMotion(w, ctrl, io).duration([0.2, 0, 0], 0.051)
  assert.equal(w.steps, 20)
  assert.equal(observations.length, 3)
  assert.ok(observations[1][4] > observations[0][4])
  assert.ok(observations[1][21] > observations[0][21])
  const prior = w.ctrl.slice()
  let check = 0
  await assert.rejects(
    new ContinuousMotion(w, ctrl, {
      ...io,
      check() {
        if (++check === 2) throw new Error('Redirected')
      },
    }).step([0.2, 0, 0]),
    /Redirected/,
  )
  assert.equal(observations.length, 4)
  assert.deepEqual(w.ctrl, prior)
  assert.equal(w.steps, 20)
})

test('short asynchronous controller chunks reuse only the accumulated simulation clock budget', async () => {
  const w = fakeWorld()
  // Simulate the renderer's clock without requiring WebGL.
  Object.defineProperty(w, 'pose', { get: () => ({ z: 0.1 }) })
  w.step = () => {
    w.steps++
  }
  const { Playback } = await import('../src/playback')
  const playback = new Playback(w)
  function* controls() {
    yield 'control'
    yield 'control'
  }
  const first = playback.playControl(controls())
  assert.equal(w.steps, 0)
  assert.equal(playback.tick(performance.now() + 50), true)
  await first
  assert.equal(w.steps, 2)
  await playback.playControl(controls())
  assert.equal(w.steps, 4)
  // The renderer is notified even though the last updates occurred between ticks.
  assert.equal(playback.tick(performance.now()), true)
  assert.equal(playback.tick(performance.now()), false)
  playback.paused = true
  const pending = playback.playControl(controls())
  assert.equal(w.steps, 4)
  assert.equal(playback.tick(performance.now() + 20), false)
  playback.cancel()
  await assert.rejects(pending, /stopped/)
  assert.equal(w.steps, 4)
})
