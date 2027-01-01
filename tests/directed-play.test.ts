import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Practice } from '../src/arena/baseball'
import { Shootout } from '../src/arena/penalties'
import { Volleyball } from '../src/arena/volleyball'
import { descent, facing, predict, radius } from '../src/arena/volleyball/flight'
import { Dodgeball } from '../src/arena/dodgeball'
import { Match } from '../src/arena/table-tennis/match'
import { Rally } from '../src/arena/table-tennis/rally'

function advance(game: { step(): void }, done: () => boolean, limit = 12000) {
  for (let i = 0; i < limit && !done(); i++) game.step()
  assert.ok(done(), 'Expected the simulator to reach the requested contact')
}

test('the deciding point closes calls while the last play finishes', () => {
  for (const game of [new Practice(1), new Volleyball(20), new Dodgeball(1), new Shootout(1)]) {
    assert.equal(game.decided, false)
    advance(game, () => game.decided, 48000)
    assert.equal(game.winner, null)
    const score = [...game.score]
    advance(game, () => game.winner !== null)
    assert.equal(game.decided, true)
    assert.deepEqual(game.score, score)
  }
})

test('corner kicks change the launch off the boot and still allow saves', () => {
  for (const side of ['left', 'right'] as const) {
    for (const height of ['low', 'high'] as const) {
      const game = new Shootout(1)
      game.aim({ side, height })
      advance(game, () => game.football.kicked)
      const { y, z } = game.football.velocity
      assert.ok(side === 'left' ? y > 4 : y < -4)
      assert.ok(height === 'high' ? z > 5 : z < 3)
      const launch = game.football.velocity.clone()
      game.aim({ side: 'middle' })
      assert.deepEqual(game.football.velocity, launch)
      advance(game, () => game.history.length === 1)
      if (side === 'right' && height === 'high') assert.equal(game.history[0].result, 'Saved')
    }
  }
})

test('called throws use different releases and a new instruction waits for possession', () => {
  const heights = (['Overhand', 'Sidearm', 'Skimmer'] as const).map((style) => {
    const game = new Dodgeball(1)
    game.callThrow(style)
    game.step()
    game.callThrow('Skimmer')
    advance(game, () => game.mode === 'live')
    const height = game.ball.z
    assert.equal(game.phase, style)
    assert.equal(game.stats[game.thrower.team][style], 1)
    advance(game, () => game.mode === 'held')
    assert.equal(game.attack.style, 'Skimmer')
    return height
  })
  assert.ok(heights[0] > heights[1] && heights[1] > heights[2])
})

test('a directed serve uses the server’s left and right and consumes one call', () => {
  for (const side of ['left', 'right'] as const) {
    for (const depth of ['short', 'deep'] as const) {
      const game = new Volleyball(20)
      game.nextServe = { side, depth }
      advance(game, () => game.stats.Serve === 1)
      const { position, velocity } = game.lastContact!
      const target = predict(position, velocity, descent(position, velocity, radius))
      const f = facing(game.serving)
      assert.ok(Math.abs(target.y * f - (side === 'left' ? 3 : -3)) < 0.001)
      assert.ok(Math.abs(target.x * f - (depth === 'short' ? 3.5 : 6.5)) < 0.001)
      assert.equal(game.nextServe, undefined)
    }
  }
})

test('line and cross-court spikes direct the actual outbound flight', () => {
  for (const aim of ['line', 'cross'] as const) {
    const game = new Volleyball(20)
    game.nextSpike = aim
    advance(game, () => game.stats.Spike === 1)
    const { position, velocity } = game.lastContact!
    const target = predict(position, velocity, descent(position, velocity, radius))
    assert.equal(target.y * position.y > 0, aim === 'line')
    assert.equal(game.nextSpike, undefined)
  }
})

test('called table tennis returns change direction and the replay uses the same aim', () => {
  for (const aim of ['left', 'right'] as const) {
    const game = new Match(1, 20)
    game.aimReturns(aim)
    const rally = game.rally
    advance(game, () => rally.ref.hits === 2)
    assert.equal(rally.v.y < 0, aim === 'left')
    game.aimReturns('line')
    advance(game, () => !!game.last)
    assert.equal(game.last!.aim, aim)
    const replay = new Rally(game.last!)
    advance(replay, () => replay.resolved)
    assert.deepEqual(replay.ball, rally.ball)
    assert.deepEqual(replay.ref.result, rally.ref.result)
    advance(game, () => game.rally !== rally)
    assert.equal(game.rally.feed.aim, 'line')
  }
})
