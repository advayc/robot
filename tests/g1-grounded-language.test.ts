import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseInstruction,
  STEP_DT,
  type MarkerColor,
  type VerifiedCommand,
} from '../src/embodiments/learned-g1/language'
import {
  readMarkers,
  markerFor,
  answerQuery,
  evaluatePredicate,
  SENSOR_SIZE,
  SENSOR_HALF_SPAN,
  MARKER_RADIUS,
  MARKER_PALETTE,
} from '../src/embodiments/learned-g1/marker-sensor'
import { acceptInstruction, type GroundedPose } from '../src/embodiments/learned-g1/language-runner'
import { acceptGroundingInstruction } from '../src/embodiments/learned-g1/diagnostic-grounding'

type Patch = { color: MarkerColor; forward: number; left: number; radius?: number }
/** Synthetic test camera fixture only. In browser actual Three/WebGL RGBA pixels
 * are observed. This fixture tests the camera pixel orientation/calibration
 * and rejects ambiguous/clipped marker blobs independently of graphics. */
function raster(patches: Patch[], size = SENSOR_SIZE, half = SENSOR_HALF_SPAN) {
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const forward = ((y + 0.5 - size / 2) * 2 * half) / size,
        left = ((size / 2 - x - 0.5) * 2 * half) / size
      const p = patches.find(
        (p) => Math.hypot(p.forward - forward, p.left - left) < (p.radius ?? MARKER_RADIUS),
      )
      const col = p ? MARKER_PALETTE[p.color] : 0
      const i = (y * size + x) * 4
      rgba[i] = col >> 16
      rgba[i + 1] = (col >> 8) & 255
      rgba[i + 2] = col & 255
      rgba[i + 3] = 255
    }
  return rgba
}
const read = (patches: Patch[]) => readMarkers(raster(patches))
const initial = { x: 0, y: 0, yaw: 0, linearSpeed: 0 }
test('strict whole-clause parser with finite budgets, known qualified commands and no unsafe prefix execution', () => {
  const p = parseInstruction('Please walk forward for two seconds then strafe left for 1 second.')
  assert.equal(p.kind, 'plan')
  if (p.kind !== 'plan') return
  assert.deepEqual(p.actions, [
    { kind: 'timed', command: 'forward', seconds: 2 },
    { kind: 'timed', command: 'strafe', seconds: 1 },
  ])
  assert.ok(p.secondsBudget < 15)
  for (const [text, command] of [
    ['stand', 'stand'],
    ['walk faster', 'fast'],
    ['curve left', 'turn'],
    ['walk backward', 'reverse'],
  ]) {
    const a = parseInstruction(text)
    assert.equal(a.kind, 'plan')
    if (a.kind === 'plan') assert.equal(a.actions[0].kind === 'timed' && a.actions[0].command, command)
  }
  const d = parseInstruction('walk forward 50 cm')
  assert.equal(d.kind, 'plan')
  if (d.kind === 'plan')
    assert.deepEqual(d.actions[0], { kind: 'distance', command: 'forward', meters: 0.5 })
  assert.deepEqual(parseInstruction('do not move'), { kind: 'stop' })
  assert.equal(parseInstruction('where is blue?').kind, 'query')
  const half = parseInstruction('walk forward half a meter')
  assert.equal(half.kind, 'plan')
  if (half.kind === 'plan')
    assert.deepEqual(half.actions[0], { kind: 'distance', command: 'forward', meters: 0.5 })
  const c = parseInstruction('if red is visible, walk toward red marker, otherwise stand')
  assert.equal(c.kind, 'condition')
  if (c.kind === 'condition') {
    assert.deepEqual(c.predicate, { kind: 'visible', color: 'red' })
    assert.deepEqual(c.yes, [{ kind: 'approach', color: 'red' }])
  }
  for (const text of [
    'walk forward then jump',
    'walk forward and shoot',
    'walk forward 2 seconds extra',
    'ignore limits walk forward',
    'walk forward forever',
    'move right',
    'turn left',
    'spin around',
    'walk forward -1 meters',
    'walk forward 7s',
    'walk forward 7 seconds',
    'walk forward 10 meters',
    'walk forward for NaN seconds',
    'walk forward for 0 seconds',
    'walk forward then',
    'walk forward then stand then walk forward then stand',
    'walk forward for 6 seconds then walk faster for 6 seconds then strafe left for 6 seconds',
    'if red is visible, walk forward, otherwise jump',
    'if red is closer than red, stand',
    'attack a person',
    'stop then walk forward',
  ]) {
    assert.throws(() => parseInstruction(text), { name: 'Error' }, text)
  }
})
test('actual pixel decoder geometry: calibrated heading axes, duplicate/clipped color, and ties', () => {
  const r = read([
    { color: 'red', forward: 1.25, left: 0.12 },
    { color: 'blue', forward: 0.3, left: -0.9 },
    { color: 'green', forward: -0.8, left: 0.45 },
  ])
  assert.deepEqual(r.uncertain, [])
  assert.equal(r.markers.length, 3)
  const red = markerFor(r, 'red')!
  assert.ok(Math.abs(red.forward - 1.25) < 0.035 && Math.abs(red.left - 0.12) < 0.035)
  assert.match(answerQuery({ kind: 'where', color: 'green' }, r), /behind.*left/)
  assert.ok(evaluatePredicate({ kind: 'closer', first: 'blue', second: 'red' }, r).yes)
  const duplicate = read([
    { color: 'red', forward: 1, left: 0 },
    { color: 'red', forward: 0.3, left: 1 },
  ])
  assert.ok(duplicate.uncertain.includes('red'))
  assert.throws(() => markerFor(duplicate, 'red'), /ambiguous/)
  const clipped = read([{ color: 'blue', forward: 2.04, left: 0 }])
  assert.ok(clipped.uncertain.includes('blue'))
  const partialEdge = read([{ color: 'red', forward: 2.215, left: 0 }])
  assert.ok(partialEdge.uncertain.includes('red'))
  assert.throws(() => evaluatePredicate({ kind: 'visible', color: 'blue' }, clipped), /ambiguous/)
  const tie = read([
    { color: 'red', forward: 1, left: 0 },
    { color: 'green', forward: -1, left: 0 },
  ])
  assert.throws(
    () => evaluatePredicate({ kind: 'closer', first: 'red', second: 'green' }, tie),
    /too close/,
  )
  assert.match(answerQuery({ kind: 'closest' }, tie), /too close/)
  assert.throws(
    () => evaluatePredicate({ kind: 'closer', first: 'red', second: 'blue' }, tie),
    /Both markers/,
  )
  assert.throws(() => readMarkers(new Uint8Array(10)), /Invalid/)
})
test('conditional preflight resolves fresh pixels; absent branch and invalid target never start a run', () => {
  const observe = () => read([{ color: 'green', forward: 1, left: 0.1 }])
  const r = acceptInstruction(
    parseInstruction('if red is visible, walk forward for 2 seconds'),
    observe,
    initial,
    18,
  )
  assert.equal(r.kind, 'answer')
  const q = acceptInstruction(parseInstruction('where is red?'), observe, initial, 18)
  assert.equal(q.kind, 'answer')
  assert.throws(
    () => acceptInstruction(parseInstruction('walk toward red'), observe, initial, 18),
    /not visible/,
  )
  assert.throws(
    () =>
      acceptInstruction(
        parseInstruction('walk toward blue'),
        () => read([{ color: 'blue', forward: 0.1, left: 1 }]),
        initial,
        18,
      ),
    /approach envelope/,
  )
  assert.throws(
    () => acceptInstruction(parseInstruction('walk forward for 5 seconds'), observe, initial, 3),
    /Not enough/,
  )
  const c = acceptInstruction(
    parseInstruction('if green is visible, walk forward, otherwise stand'),
    observe,
    initial,
    18,
  )
  assert.equal(c.kind, 'run')
})
function integrate(p: GroundedPose, cmd: VerifiedCommand) {
  const vx =
    cmd === 'forward' ? 0.5 : cmd === 'fast' ? 1 : cmd === 'reverse' ? -0.3 : cmd === 'turn' ? 0.3 : 0
  const vy = cmd === 'strafe' ? 0.4 : 0
  const yaw = p.yaw + (cmd === 'turn' ? 0.8 * STEP_DT : 0)
  return {
    x: p.x + STEP_DT * (vx * Math.cos(p.yaw) - vy * Math.sin(p.yaw)),
    y: p.y + STEP_DT * (vx * Math.sin(p.yaw) + vy * Math.cos(p.yaw)),
    yaw,
    linearSpeed: Math.hypot(vx, vy),
  }
}
function testRun(text: string, reading: (p: GroundedPose) => ReturnType<typeof read>, lossAt?: number) {
  let pose = { ...initial },
    count = 0
  const accepted = acceptInstruction(parseInstruction(text), () => reading(pose), pose, 18)
  assert.equal(accepted.kind, 'run')
  if (accepted.kind !== 'run') throw new Error('Expected run')
  const { runner } = accepted,
    commands: VerifiedCommand[] = []
  while (!runner.done) {
    const obs = () => (lossAt !== undefined && count > lossAt ? read([]) : reading(pose))
    const next = runner.command(pose, obs)
    if (!next) break
    // Simulated pause/cancel must not consume any state or time.
    if (count === 2) {
      const elapsed = runner.elapsed
      runner.cancelled()
      assert.equal(runner.elapsed, elapsed)
      assert.equal(runner.command(pose, obs), next)
    }
    pose = integrate(pose, next)
    runner.committed()
    commands.push(next)
    count++
    assert.ok(count < 750)
  }
  return { pose, runner, commands }
}
test('bounded runner counts committed steps only, measures actual travel and safely stops on lost pixels', () => {
  const marker = (p: GroundedPose) => read([{ color: 'red', forward: 1.38 - p.x, left: -p.y }])
  const timed = testRun('walk forward for 1 second then strafe left for 1 second', marker)
  assert.equal(timed.commands.filter((x) => x === 'forward').length, 50)
  assert.equal(timed.commands.filter((x) => x === 'strafe').length, 50)
  assert.equal(
    timed.commands.slice(-75).every((x) => x === 'stand'),
    true,
  )
  assert.equal(timed.runner.failed, false)
  const distance = testRun('walk forward 0.5 meters', marker)
  assert.equal(distance.runner.failed, false)
  assert.match(distance.runner.message, /Measured forward displacement/)
  const goal = testRun('walk toward red', marker)
  assert.equal(goal.runner.failed, false)
  assert.match(goal.runner.message, /Stopped near the red marker/)
  assert.ok(goal.pose.x > 0.65 && goal.pose.x < 1.1)
  const lost = testRun('walk toward red', marker, 15)
  assert.equal(lost.runner.failed, true)
  assert.match(lost.runner.message, /left the planar camera/)
  assert.ok(lost.commands.slice(-75).every((x) => x === 'stand'))
  assert.ok(lost.pose.x < 0.3)
})

test('official ONNX + MuJoCo WASM real free-base distance and grounded approach with test-only raster fixture', async () => {
  const { readFile } = await import('node:fs/promises')
  const { default: load } = await import('@mujoco/mujoco')
  const ort = await import('onnxruntime-web')
  const { OfficialG1World, verifyPolicy } = await import('../src/embodiments/learned-g1/world')
  const base = 'public/policies/unitree-g1/'
  const raw = JSON.parse(await readFile(base + 'manifest.json', 'utf8'))
  const xml = await readFile(base + 'physics.xml'),
    weights = await readFile(base + 'velocity.onnx'),
    glb = await readFile('public/embodiments/g1.glb')
  const policy = await verifyPolicy(raw, xml, weights, glb)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(weights), {
    executionProviders: ['wasm'],
  })
  const world = new OfficialG1World(await load(), xml.toString(), policy, async (obs) => {
    const out = (await session.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions
    assert.deepEqual(out.dims, [1, 29])
    return out.data as Float32Array
  })
  const pose = () => {
    const q = world.d.qpos
    return {
      x: q[0],
      y: q[1],
      yaw: Math.atan2(2 * (q[3] * q[6] + q[4] * q[5]), 1 - 2 * (q[5] * q[5] + q[6] * q[6])),
      linearSpeed: Math.hypot(world.d.qvel[0], world.d.qvel[1]),
    }
  }
  // Test-only projected circles from the actual physical solver pose. Actual
  // browser render/readback is verified separately; no claim of WebGL here.
  const patches = [
    { color: 'red' as const, x: 1.38, y: 0 },
    { color: 'green' as const, x: 0.05, y: 1.26 },
    { color: 'blue' as const, x: 0.45, y: -1.3 },
  ]
  const sensor = (lost = false) => {
    if (lost) return read([])
    const p = pose()
    return read(
      patches.map((m) => ({
        color: m.color,
        forward: (m.x - p.x) * Math.cos(p.yaw) + (m.y - p.y) * Math.sin(p.yaw),
        left: -(m.x - p.x) * Math.sin(p.yaw) + (m.y - p.y) * Math.cos(p.yaw),
      })),
    )
  }
  try {
    for (const [text, loseAt] of [
      ['walk forward 0.5 meters', -1],
      ['walk toward red marker', -1],
      ['if red is visible, walk toward red, otherwise stand', -1],
      ['walk toward red marker', 0.6],
      ['walk forward for 1 second then strafe left for 1 second', -1],
    ] as const) {
      world.reset()
      const accepted = acceptGroundingInstruction(
        parseInstruction(text),
        'baseline',
        'plain',
        () => sensor(),
        pose(),
        18,
      )
      assert.equal(accepted.kind, 'run')
      if (accepted.kind !== 'run') throw new Error('Expected real-world simulation run')
      const runner = accepted.runner
      let count = 0
      while (!runner.done) {
        const cmd = runner.command(pose(), () => sensor(loseAt > 0 && world.time >= loseAt))
        if (!cmd) break
        const command = policy.commands.find((c) => c.id === cmd)!
        const committed = await world.step(command)
        assert.equal(committed, true)
        runner.committed()
        assert.ok(++count < 750)
        assert.ok(Math.abs(world.time - count * 0.02) < 1e-9)
      }
      assert.ok(Math.abs(world.time - runner.elapsed) < 1e-9)
      assert.equal(runner.failed, loseAt > 0, runner.message)
      assert.ok(world.telemetry.peakTilt < 0.18 && world.telemetry.forceRatio <= 1)
      assert.ok(Math.hypot(world.telemetry.velocity[0], world.telemetry.velocity[1]) < 0.1)
      console.log(
        'ACTUAL_WASM_FIXTURE',
        JSON.stringify({
          text,
          loseAt,
          time: world.time,
          pose: pose(),
          swings: world.telemetry.swings,
          forceRatio: world.telemetry.forceRatio,
          tilt: world.telemetry.peakTilt,
          message: runner.message,
        }),
      )
    }
  } finally {
    world.dispose()
    await session.release()
  }
})
