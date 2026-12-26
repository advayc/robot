import test from 'node:test'
import assert from 'node:assert/strict'
import { actorObservation, targetControls } from '../src/volleyball-reference/observation'
import type { ReferenceManifest, SyntheticReference } from '../src/volleyball-reference/observation'
test('independent actor observation ABI uses reference commands, live relative geometry and previous actions, not pose playback', () => {
  const m: ReferenceManifest = {
    schemaVersion: 1,
    kind: 'synthetic-g1-reference-policy-contract',
    upstreamRevision: 'eddac66d5a1e07e592fed6fb707476c870949a6b',
    physicsDt: 0.005,
    decimation: 4,
    actorHz: 50,
    actorInput: { name: 'obs', shape: [1, 171] },
    actorOutput: { name: 'actions', shape: [1, 29] },
    observationTerms: [],
    browserParity: false,
    rolloutAccepted: false,
    defaultJointPosition: Array(29).fill(0),
    defaultJointVelocity: Array(29).fill(0),
    encoderBias: Array(29).fill(0),
    jointNames: Array.from({ length: 29 }, (_, i) => 'j' + i),
    jointQposIndices: Array.from({ length: 29 }, (_, i) => i),
    jointDofIndices: Array.from({ length: 29 }, (_, i) => i),
    anchorBodyId: 0,
    handBodyId: 1,
    ballBodyId: 2,
    ballDofIndex: 29,
    ballQposIndex: 29,
    imuSensors: { imu_lin_vel: { adr: 0, dim: 3 }, imu_ang_vel: { adr: 3, dim: 3 } },
    actionTargets: Array.from({ length: 29 }, (_, i) => ({
      name: 'j' + i,
      actuatorId: i,
      jointId: i,
      qposIndex: i,
      dofIndex: i,
      forceLimited: true,
      forceRange: [-10, 10],
      gain: [1],
      bias: [-1],
      scale: 0.25,
      offset: 0.1,
      controlLimited: true,
      controlRange: [-1, 1],
    })),
    clipActions: null,
  }
  const ref: SyntheticReference = {
    fps: 50,
    jointNames: m.jointNames,
    referenceJointPosition: [Array(29).fill(0.15)],
    referenceJointVelocity: [Array(29).fill(0.2)],
    referenceAnchorPosition: [[2, 1, 1]],
    referenceAnchorQuaternion: [[1, 0, 0, 0]],
    handOffset: [0.1, 0, 0],
  }
  const ctx = {
    frame: 0,
    origin: [0, 0, 0] as [number, number, number],
    previousActions: Array(29).fill(0.05),
    ballActive: true,
    ballHit: false,
    state: {
      qpos: Array(29).fill(0.2),
      qvel: [...Array(29).fill(0.3), 1, 2, 3],
      sensordata: [4, 5, 6, 7, 8, 9],
      xpos: [1, 1, 1, 1.5, 1, 1, 2, 1, 1.5],
      xquat: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    },
  }
  const a = actorObservation(m, ref, ctx)
  assert.equal(a.length, 171)
  assert.deepEqual([...a.slice(58, 67)], [1, 0, 0, 1, 0, 0, 1, 0, 0])
  assert.deepEqual([...a.slice(67, 73)], [4, 5, 6, 7, 8, 9])
  assert.deepEqual([...a.slice(160, 166)], [1, 0, 0.5, 1, 2, 3])
  assert.ok(Math.abs(a[166] - 0.4) < 1e-6)
  assert.deepEqual([...a.slice(169)], [1, 0])
  const ctrl = targetControls(m, Array(29).fill(0.2), 29)
  assert.ok(ctrl.every((v) => Math.abs(v - 0.15) < 1e-9))
  assert.throws(() => targetControls(m, Array(29).fill(100), 29))
})
