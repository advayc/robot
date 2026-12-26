/** Actual independent MuJoCo WASM CPU trace of the exact conventional flex task; no browser or renderer. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import load from '@mujoco/mujoco'
import { FlexWorld, dt, pins, stepsPerTrial } from '../../src/flex/world'

const output = process.argv[2]
assert.ok(output, 'Pass output path')
const raw = readFileSync('public/flex/net.xml'),
  digest = createHash('sha256').update(raw).digest('hex')
assert.equal(digest, '579eb25f5a626812900264f6722dc76aa02292bc7664df28d1700a8d83ba2a22')
const engine = await load(),
  world = new FlexWorld(engine, raw.toString('utf8'), 'medium', 0.37),
  m = world.m,
  d = world.d
const ticks = stepsPerTrial,
  stride = 25,
  rounded = (values: ArrayLike<number>) => Array.from(values, (v) => Math.round(v * 1e9) / 1e9)
try {
  assert.equal(m.neq, 0)
  const rest = Float64Array.from(world.rest),
    faces = Array.from({ length: 128 }, (_, i) => [
      world.triangles[3 * i],
      world.triangles[3 * i + 1],
      world.triangles[3 * i + 2],
    ])
  const vertexBodies = Array.from(m.flex_vertbodyid as Int32Array),
    masses = vertexBodies.map((i) => m.body_mass[i] as number)
  assert.ok(pins.every((i) => vertexBodies[i] === 0))
  const moving = masses.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(moving - 0.1814814814814815) < 1e-10)
  const edges = new Map<string, [number, number]>()
  for (const f of faces)
    for (const [a, b] of [
      [f[0], f[1]],
      [f[1], f[2]],
      [f[2], f[0]],
    ]) {
      const p = Math.min(a, b),
        q = Math.max(a, b)
      edges.set(`${p}:${q}`, [p, q])
    }
  const lengths = Array.from(edges.values(), ([a, b]) => ({
    a,
    b,
    rest: Math.hypot(
      rest[3 * b] - rest[3 * a],
      rest[3 * b + 1] - rest[3 * a + 1],
      rest[3 * b + 2] - rest[3 * a + 2],
    ),
  }))
  assert.ok(lengths.every((e) => e.rest > 0))
  const ratio = () => {
    let max = 0
    const v = world.vertices
    for (const e of lengths)
      max = Math.max(
        max,
        Math.hypot(
          v[3 * e.b] - v[3 * e.a],
          v[3 * e.b + 1] - v[3 * e.a + 1],
          v[3 * e.b + 2] - v[3 * e.a + 2],
        ) / e.rest,
      )
    return max
  }
  const j = engine.mj_name2id(m, 3, 'ball_free'),
    bid = engine.mj_name2id(m, 1, 'ball'),
    q = world.ballQ,
    v = m.jnt_dofadr[j]
  const frames = [],
    ballPosePerTick = [],
    contactTicks: number[] = []
  let peakEdge = 1,
    prior = 0
  const ballPose = () => rounded((d.qpos as Float64Array).slice(q, q + 7))
  const sample = (k: number, touch: boolean, stretch: number) => ({
    tick: k,
    timeS: Math.round(k * dt * 1e9) / 1e9,
    verticesM: rounded(world.vertices),
    ballVelocity: rounded((d.qvel as Float64Array).slice(v, v + 6)),
    centerSagM: world.centerSag,
    maxEdgeStretchRatio: stretch,
    ballFlexContact: touch,
  })
  ballPosePerTick.push(ballPose())
  frames.push(sample(0, false, ratio()))
  const start = performance.now()
  for (let k = 1; k <= ticks; k++) {
    world.step()
    const r = world.result,
      touch = r.contactSteps > prior
    prior = r.contactSteps
    if (touch) contactTicks.push(k)
    const stretch = ratio()
    peakEdge = Math.max(peakEdge, stretch)
    ballPosePerTick.push(ballPose())
    if (k % stride === 0) frames.push(sample(k, touch, stretch))
  }
  const wall = (performance.now() - start) / 1000,
    r = world.result
  assert.equal(frames.length, 61)
  assert.equal(ballPosePerTick.length, 1501)
  assert.equal(r.contactSteps, contactTicks.length)
  assert.ok(r.finished && contactTicks.length > 0 && r.anchorDrift < 1e-7)
  const report = {
    schemaVersion: 1,
    kind: 'conventional-flex-portable-trace',
    solver: 'MuJoCo WASM finite-element elasticity',
    engine: engine.mj_versionString(),
    sourceSha256: digest,
    releaseEligible: false,
    settings: {
      material: 'medium',
      youngPa: 40000,
      poisson: 0.25,
      thicknessM: 0.008,
      damping: 0.01,
      selfCollision: false,
      dropHeightM: 0.37,
      gravityMps2: [0, 0, -9.81],
      timestepS: dt,
      ticks,
      sampleStride: stride,
      positionRoundingDecimals: 9,
      coordinateSystem: 'right-handed z-up, meters',
      dynamicBall: true,
    },
    geometry: {
      restVerticesM: rounded(rest),
      triangles: faces,
      pins,
      vertexMassKg: rounded(masses),
      declaredFlexMassKg: 0.3,
      movingVertexMassKg: moving,
      ballRadiusM: 0.1,
      ballMassKg: m.body_mass[bid],
      ballInertiaKgM2: rounded((m.body_inertia as Float64Array).slice(3 * bid, 3 * bid + 3)),
    },
    summary: {
      simulatedSeconds: r.simulatedSeconds,
      contactSteps: r.contactSteps,
      firstContactTick: contactTicks[0],
      lastContactTick: contactTicks.at(-1),
      peakCenterSagM: r.peakCenterSag,
      anchorDriftM: r.anchorDrift,
      minimumBallZM: r.minimumBallZ,
      finalBallZM: r.ballZ,
      peakEdgeStretchRatio: peakEdge,
      warning: false,
      wallSeconds: wall,
      renderer: false,
    },
    contactTicks,
    ballPosePerTick,
    frames,
  }
  writeFileSync(output, JSON.stringify(report) + '\n')
  console.log(report.summary)
} finally {
  world.dispose()
}
