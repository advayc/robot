import test from 'node:test'
import assert from 'node:assert/strict'
import { HalfCourt, dt } from '../src/arena/half-court/game'
import { RallyPlayback } from '../src/arena/side-on-badminton/playback'
import type { Frame } from '../src/arena/side-on-badminton/contract'

test('drive and kick uses all three attackers with a live dribble and two free passes', () => {
  const g = new HalfCourt()
  g.next = 'Drive & kick'
  const handlers = new Set([g.handler.id])
  const flights = [0, 0]
  let dribbled = false
  while (g.phase !== 'flight' && g.clock < 9) {
    if (g.phase === 'swing' && g.time > 38 * dt) {
      assert.equal(g.playName, 'Drive & kick')
      flights[g.passes]++
    }
    if (g.phase === 'drive' && g.ball.bounces > 0) dribbled = true
    g.step()
    handlers.add(g.handler.id)
  }
  assert.equal(g.phase, 'flight')
  assert.equal(handlers.size, 3)
  assert.equal(g.passes, 2)
  assert.equal(g.play, 'Three-pointer')
  assert.equal(g.playName, 'Three-pointer')
  assert.ok(dribbled)
  assert.ok(flights.every((n) => n > 35))
  assert.equal(g.next, null)
})

test('bursty worker frames advance at display cadence without extrapolation, even in slow motion', () => {
  for (const rate of [1, 0.5]) {
    const queue = new RallyPlayback()
    const times = []
    let tick = 0
    for (let f = 0; f < 100; f++) {
      const limit = Math.floor((f * 2 + 4) * rate) - (f % 3 === 0 ? 1 : 0)
      while (tick < limit) queue.push({ time: ++tick / 120 } as Frame)
      const { a, b, fraction } = queue.sample(1000 + (f * 1000) / 60, rate)!
      assert.ok(fraction >= 0 && fraction <= 1)
      times.push(a.time + (b ? fraction * (b.time - a.time) : 0))
    }
    for (let i = 4; i < times.length; i++)
      assert.ok(Math.abs(times[i] - times[i - 1] - rate / 60) < 0.001)
    const held = queue.sample(5123, rate)!
    assert.ok(held.a.time <= tick / 120)
    queue.clear()
    assert.equal(queue.sample(5200, rate), undefined)
    queue.push({ time: 1 / 120 } as Frame)
    const reset = queue.sample(5210, rate)!
    assert.equal(reset.a.time, 1 / 120)
    assert.equal(reset.fraction, 0)
    assert.equal(reset.b, undefined)
  }
})
