import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Playback } from '../src/playback'
import type { World } from '../src/sim/physics'

function* movement(count: number) {
  for (let i = 0; i < count; i++) yield 'Step'
}

function setup() {
  let requests = 0
  const world = {
    dt: 0.01,
    steps: 0,
    pose: { z: 0.1 },
    step() {
      this.steps++
    },
  }
  const playback = new Playback(world as unknown as World, () => requests++)
  return { world, playback, requests: () => requests }
}

test('playback wakes for work, including a frame too early to advance physics, and sleeps at completion', async (t) => {
  t.mock.method(performance, 'now', () => 1000)
  const { world, playback, requests } = setup()
  const run = playback.play(movement(2))
  assert.equal(requests(), 1)
  assert.equal(playback.tick(1001), false)
  assert.equal(requests(), 2)
  assert.equal(playback.tick(1015), true)
  assert.equal(requests(), 3)
  assert.equal(playback.tick(1035), true)
  await run
  assert.equal(world.steps, 2)
  assert.equal(requests(), 3)
})

test('resuming without paused ticks keeps fractional time and discards the wall-clock gap', async (t) => {
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  const { world, playback, requests } = setup()
  const run = playback.play(movement(4))
  assert.equal(playback.tick(1015), true)
  assert.equal(world.steps, 1)
  playback.paused = true
  assert.equal(playback.tick(1020), false)
  assert.equal(requests(), 2)
  now += 60000
  playback.paused = false
  assert.equal(requests(), 3)
  assert.equal(playback.tick(now + 2), false)
  assert.equal(playback.tick(now + 6), true)
  assert.equal(world.steps, 2)
  playback.tick(now + 40)
  await run
  assert.equal(world.steps, 4)
})

test('controller updates between ticks wake the display and a paused queue can be cancelled quietly', async (t) => {
  t.mock.method(performance, 'now', () => 1000)
  const { playback, requests, world } = setup()
  const first = playback.playControl(movement(1))
  playback.tick(1050)
  await first
  await playback.playControl(movement(1))
  assert.equal(world.steps, 2)
  assert.equal(requests(), 2)
  assert.equal(playback.tick(1050), true)
  assert.equal(playback.tick(1050), false)
  playback.paused = true
  const cancelled = playback.playControl(movement(1))
  playback.cancel()
  await assert.rejects(cancelled, /stopped/)
  assert.equal(requests(), 2)
  assert.equal(world.steps, 2)
})

test('a stale frame can coalesce controller packets without delaying the last pose again', async (t) => {
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  const { world, playback, requests } = setup()
  const samples: number[] = []
  playback.onStep = () => samples.push(world.steps)
  const first = playback.playControl(movement(1))
  assert.equal(playback.tick(1100), true)
  await first

  now = 1120
  await playback.playControl(movement(2))
  const before = requests()
  assert.equal(playback.tick(1117), false)
  assert.equal(requests(), before + 1, 'wake even if this was the last packet')
  now = 1136
  await playback.playControl(movement(2))
  assert.deepEqual(samples, [1, 2, 3, 4, 5])
  assert.equal(playback.tick(1133), true, 'a newer packet cannot move the original deadline')
  assert.equal(playback.tick(1150), false)
})

test('controller draws stay immediate at 60 Hz, on pause and on stop', async (t) => {
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  const { playback } = setup()
  playback.speed = 4
  const first = playback.playControl(movement(1))
  assert.equal(playback.tick(1017), true)
  await first
  now = 1035
  await playback.playControl(movement(1))
  assert.equal(playback.tick(1033), true, 'less than one display interval of budget remains')

  const refill = playback.playControl(movement(5))
  assert.equal(playback.tick(1135), true)
  await refill
  now = 1155
  await playback.playControl(movement(1))
  playback.paused = true
  assert.equal(playback.tick(1152), true)
  playback.paused = false
  now = 1172
  await playback.playControl(movement(1))
  playback.cancel()
  assert.equal(playback.tick(1169), true)
  assert.equal(playback.tick(1186), false)
})
