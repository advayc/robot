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
