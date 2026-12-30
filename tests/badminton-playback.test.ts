import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import load from '@mujoco/mujoco'
import { Vector3 } from 'three'
import { emptyResult, type Frame } from '../src/arena/side-on-badminton/contract'
import { RallyPlayback } from '../src/arena/side-on-badminton/playback'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { ShuttlePath } from '../src/arena/side-on-badminton/shuttle-path'

test('a slower worker still supplies evenly spaced display poses without extrapolating', () => {
  for (const hz of [60, 144]) {
    const queue = new RallyPlayback()
    let newest = 0,
      previous = 0
    const rate = 0.61
    for (let f = 0; f < 8 * hz; f++) {
      const wallSeconds = f / hz
      const available = Math.floor(wallSeconds * rate * 120) - (f % 5 === 0 ? 1 : 0)
      while (newest < available) queue.push({ time: ++newest / 120, wallSeconds } as Frame)
      const pose = queue.sample(1000 + wallSeconds * 1000, 1)
      if (!pose) continue
      const { a, b, fraction } = pose
      const time = a.time + (b ? (b.time - a.time) * fraction : 0)
      assert.ok(time >= previous && time <= newest / 120 + 1e-9)
      if (wallSeconds >= 2) assert.ok(Math.abs((time - previous) * hz - rate) < 0.07)
      previous = time
    }
    assert.ok(Math.abs(previous - newest / 120) < 0.035)
  }
})

test('a recurring 33 ms planning pause leaves enough buffered poses for smooth draws', () => {
  for (const hz of [60, 120, 144]) {
    const queue = new RallyPlayback()
    let newest = 0,
      previous = 0
    for (let f = 0; f < 8 * hz; f++) {
      const wallSeconds = f / hz
      // A solve holds the last two 60 Hz draws every half second. The
      // worker then delivers all the missed ticks together.
      if (f % (hz / 2) < hz / 2 - Math.round(hz / 30)) {
        while (newest < Math.floor(120 * wallSeconds))
          queue.push({ time: ++newest / 120, wallSeconds } as Frame)
      }
      const pose = queue.sample(1000 + wallSeconds * 1000, 1)
      if (!pose) continue
      const { a, b, fraction } = pose
      const time = a.time + (b ? (b.time - a.time) * fraction : 0)
      if (wallSeconds >= 2) {
        assert.ok(Math.abs((time - previous) * hz - 1) < 0.11, 'a stall or jump in playback')
        assert.ok(time <= newest / 120 && time > newest / 120 - 0.065)
      }
      previous = time
    }
  }
})

test('the trail goes through the actual hit and blur follows only the outbound flight', () => {
  const frame = (time: number, y: number, episodes: number) =>
    ({ time, geomPos: new Float64Array([0, y, 0]), result: { ...emptyResult(), episodes } }) as Frame
  const flight = new ShuttlePath()
  const incoming = frame(1, 0.08, 0)
  const contact = frame(1.004, 0, 1)
  const rebound = frame(1.006, 0.022, 1)
  const cork = new Vector3(0, 0.11, 0)
  const n = flight.update(0, [incoming, contact], rebound, 1.012, cork)
  assert.equal(n, 4)
  assert.equal(flight.positions[4], 0)
  assert.ok(flight.exposureStart.length() < 1e-8)
  assert.ok(flight.colors[3] < flight.colors[15])
  // Multiple draws between adjacent ticks replace the fractional position.
  assert.equal(flight.update(0, [], rebound, 1.013, cork), 4)
  assert.equal(flight.update(0, [], frame(0, 1, 0), 0, new Vector3(0, 1, 0)), 1)
  assert.equal(flight.exposureStart.y, 1)
  const snapshot = { time: 0.02, geomPos: new Float64Array([0, 1.1, 0]) } as Frame
  assert.equal(flight.update(0, [], snapshot, snapshot.time, new Vector3(0, 1.1, 0)), 2)
})

test('playback samples preserve the measured cork reversal and the same smash outcome', async () => {
  const engine = await load()
  const sim = createRally(engine, readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'))
  try {
    const cork = 3 * engine.mj_name2id(sim.m, engine.mjtObj.mjOBJ_GEOM.value, 'shuttle_cork')
    function capture(hz: number, impacts = false) {
      const run = sim.run({ drill: 'smash', seed: 1 }, hz, impacts)
      const samples = new Map<number, Vector3>()
      for (;;) {
        const step = run.next()
        if (step.done) return { samples, point: step.value }
        samples.set(Math.round(sim.d.time * 2000), new Vector3().fromArray(sim.d.geom_xpos, cork))
      }
    }
    const reference = capture(2000)
    const display = capture(120, true)
    assert.deepEqual(display.point, reference.point)
    const impact = Math.round(reference.point.contacts[0].time * 2000)
    assert.ok(display.samples.has(impact))
    for (let i = impact - 18; i <= impact + 18; i++) {
      let a = i,
        b = i
      while (a > 0 && !display.samples.has(a)) a--
      while (b <= reference.samples.size && !display.samples.has(b)) b++
      const at = display.samples.get(a)!.clone()
      if (a !== b) at.lerp(display.samples.get(b)!, (i - a) / (b - a))
      assert.ok(at.distanceTo(reference.samples.get(i)!) < 0.002, 'missed the cork by over 2 mm')
    }
  } finally {
    sim.close()
  }
})
