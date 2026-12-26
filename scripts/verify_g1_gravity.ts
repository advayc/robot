/** Verify Earth gravity on the actual physical G1 layup and real 60Hz clock.
 * No-contact intervals use MuJoCo's contact records, not a fitted trajectory.
 * This measures the shipped scoped practice skill, not general gameplay. */
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { HumanoidShotWorld, verifyShotContract } from '../src/arena/humanoid/world'

const xml = readFileSync('public/arena/g1-basketball.xml')
const contract = await verifyShotContract(
  JSON.parse(readFileSync('public/arena/g1-basketball.json', 'utf8')),
  xml,
)
const engine = await load()
const world = new HumanoidShotWorld(engine, xml.toString(), contract)
const m = world.m,
  d = world.d,
  ball = engine.mj_name2id(m, 5, 'sports_ball'),
  body = engine.mj_name2id(m, 1, 'sports_ball')
const g = Array.from(m.opt.gravity as Float64Array)
assert.deepEqual(g, [0, 0, -9.81])
const samples: {
  tick: number
  time: number
  position: number[]
  velocity: number[]
  acceleration: number[]
  physicalContacts: string[]
  free: boolean
}[] = []
try {
  let tick = 0
  while (!world.finished) {
    const before = Array.from(d.qvel.slice(35, 38) as Float64Array)
    world.step()
    tick++
    const after = Array.from(d.qvel.slice(35, 38) as Float64Array)
    const names: string[] = []
    const contacts = d.contact
    try {
      for (let i = 0; i < d.ncon; i++) {
        const c = contacts.get(i)!,
          touching = c.dist <= 0,
          a = c.geom1,
          b = c.geom2
        c.delete()
        if (touching && (a === ball || b === ball))
          names.push(engine.mj_id2name(m, 5, a === ball ? b : a))
      }
    } finally {
      contacts.delete()
    }
    const acceleration = after.map((v, i) => (v - before[i]) / contract.timestep)
    const force = Array.from(d.xfrc_applied.slice(body * 6, body * 6 + 3) as Float64Array)
    const free = names.length === 0 && force.every((v) => v === 0)
    samples.push({
      tick,
      time: world.time,
      position: Array.from(d.qpos.slice(36, 39) as Float64Array),
      velocity: after,
      acceleration,
      physicalContacts: names,
      free,
    })
  }
  const r = world.result
  assert.ok(r.scored && r.upright)
  // Exactly the interval after the last contacting hand and before the hoop
  // crossing, excluding any ball contact (including a possible rim collision).
  const release = (r.crossingTime ?? 0) - (r.secondsSinceContact ?? 0)
  const flight = samples.filter(
    (s) => s.time > release + 1e-8 && s.time < r.crossingTime! + 1e-8 && s.free,
  )
  const intervening = samples.filter((s) => s.time > release + 1e-8 && s.time < r.crossingTime! + 1e-8)
  const collisionSamples = intervening.filter((s) => !s.free)
  const collisionNames = [...new Set(collisionSamples.flatMap((s) => s.physicalContacts))].sort()
  const intervals: {
    firstTick: number
    lastTick: number
    firstTimeSeconds: number
    lastTimeSeconds: number
    steps: number
  }[] = []
  for (const s of flight) {
    const last = intervals.at(-1)
    if (last && last.lastTick + 1 === s.tick) {
      last.lastTick = s.tick
      last.lastTimeSeconds = s.time
      last.steps++
    } else
      intervals.push({
        firstTick: s.tick,
        lastTick: s.tick,
        firstTimeSeconds: s.time,
        lastTimeSeconds: s.time,
        steps: 1,
      })
  }
  assert.ok(flight.length >= 60)
  assert.ok(collisionNames.some((name) => name.startsWith('rim_')))
  const mean = flight.reduce((sum, s) => sum + s.acceleration[2], 0) / flight.length
  const maxError = Math.max(...flight.map((s) => Math.abs(s.acceleration[2] - g[2])))
  const maxHorizontal = Math.max(...flight.map((s) => Math.hypot(s.acceleration[0], s.acceleration[1])))
  assert.ok(Math.abs(mean + 9.81) < 1e-6)
  assert.ok(maxError < 1e-5)
  assert.ok(maxHorizontal < 1e-5)
  assert.equal(tick, 2300)
  const schedule = Array.from({ length: Math.round(contract.timeoutSeconds * 60) }, (_, i) => {
    const targetTick = Math.round((i + 1) / 60 / contract.timestep)
    const s = samples[targetTick - 1]
    return {
      frame: i + 1,
      targetTick,
      simulatedTime: s.time,
      idealTime: (i + 1) / 60,
      position: s.position,
      velocity: s.velocity,
      physicalContacts: s.physicalContacts,
    }
  })
  const maxTimeError = Math.max(...schedule.map((s) => Math.abs(s.simulatedTime - s.idealTime)))
  assert.equal(schedule.length, 276)
  assert.ok(maxTimeError <= 0.001001)
  const result = {
    modelSha256: contract.modelSha256,
    engine: 'MuJoCo WASM',
    gravity: g,
    physicsStepSeconds: contract.timestep,
    actualEpisodeTimeSeconds: world.time,
    actualShot: r,
    freeFlight: {
      lastPalmContactSeconds: release,
      intervalSolverSteps: intervening.length,
      ballCollisionStepsWithinInterval: collisionSamples.length,
      contactedGeomsWithinInterval: collisionNames,
      contiguousFreeFlightIntervals: intervals,
      caveat:
        'Time since last hand contact includes rim collisions; it is not a continuous airborne duration.',
      crossingSeconds: r.crossingTime,
      sampleCount: flight.length,
      firstTimeSeconds: flight[0].time,
      lastTimeSeconds: flight.at(-1)!.time,
      meanVerticalAccelerationMetersPerSecondSquared: mean,
      maximumAbsoluteErrorMetersPerSecondSquared: maxError,
      maximumHorizontalAccelerationMetersPerSecondSquared: maxHorizontal,
      samples: flight,
      interveningCollisionSamples: collisionSamples,
    },
    captureClock: {
      framesPerSecond: 60,
      frames: schedule.length,
      maximumAbsoluteTimeErrorSeconds: maxTimeError,
      samples: schedule,
    },
  }
  mkdirSync('reports/sports', { recursive: true })
  writeFileSync('reports/sports/g1-basketball-gravity.json', JSON.stringify(result, null, 2) + '\n')
  console.log(
    JSON.stringify(
      {
        ...result,
        freeFlight: { ...result.freeFlight, samples: undefined, interveningCollisionSamples: undefined },
        captureClock: { ...result.captureClock, samples: undefined },
      },
      null,
      2,
    ),
  )
} finally {
  world.dispose()
}
