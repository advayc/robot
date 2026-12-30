import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Point } from '../src/arena/match/contract'
import { Playback } from '../src/arena/match/playback'
import { Volleyball } from '../src/arena/volleyball'
import { court, dt, launch, other, point, radius, won } from '../src/arena/volleyball/flight'

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

test('every new service starts on the supporting hand without a flight across the court', () => {
  const game = new Volleyball(20)
  const replay = new Playback()
  let replacements = 0
  let scoredAt = 0
  let heldAt = 0
  let server = -1
  while (game.winner === null) {
    assert.ok(game.clock < 1200)
    const { ball, phase } = game
    const before = { ...ball }
    if (phase === 'Service') {
      const holder = game.players.find(
        (p) => p.team === game.serving && distance(p.leftHand, ball) < 0.15,
      )
      assert.ok(holder)
      if (game.tick === heldAt) server = holder.id
      assert.equal(holder.id, server)
      assert.ok(distance(point(ball.x, ball.y, ball.z - 0.13), holder.leftHand) < 1e-8)
    }
    if (phase === 'Point') replay.record(game)
    game.step()
    if (phase !== 'Point' && game.phase === 'Point') scoredAt = game.tick
    if (phase !== 'Service' && game.phase === 'Service') {
      replacements++
      heldAt = game.tick
      assert.equal(phase, 'Point')
      assert.equal(heldAt - scoredAt, Math.round(2.42 / dt))
      assert.notEqual(game.ball, ball)
      assert.deepEqual(ball, before)
      assert.equal(ball.z, radius)
      replay.record(game)
      const between = replay.sample(replay.length - 1.5)
      assert.deepEqual(between.ball, before)
      assert.deepEqual(replay.sample(replay.length - 1).ball, game.ball)
      const support = point(game.ball.x, game.ball.y, game.ball.z - 0.13)
      assert.ok(
        between.players.some((p) => p.team === game.serving && distance(p.leftHand!, support) < 0.001),
        'the incoming ball meets the previous palm position without snapping the arm',
      )
    } else {
      assert.equal(game.ball, ball)
      assert.ok(distance(game.ball, before) < (phase === 'Service' ? 4 : 25) * dt)
    }
    if (game.phase === 'Toss' && phase === 'Service')
      assert.equal(game.tick - heldAt, Math.round(0.5 / dt))
    if (game.lastContact?.tick === game.tick && game.lastContact.kind === 'Serve')
      assert.equal(game.lastContact.player, server)
  }
  assert.equal(replacements, game.score[0] + game.score[1] - 1)
  assert.ok(replacements >= 14)
  assert.ok(won(game.score, game.winner))
  assert.ok(game.tick > scoredAt)
  assert.equal(game.ball.z, radius)
  assert.deepEqual(game.velocity, point())
})

test('a match-point net fault lets the hitter and blocker land and the loose ball settle', () => {
  const game = new Volleyball(20)
  while (game.phase !== 'Spike') {
    game.step()
    assert.ok(game.clock < 60)
  }
  // Use a real attack and block, directing this spike into the tape at match point.
  const scorer = other(game.players[game.lastContact!.player].team)
  game.score[scorer] = 14
  game.velocity = launch(game.ball, point(0, game.ball.y, court.netHeight - 0.05), 0.08)
  while (game.score[scorer] === 14) {
    game.step()
    assert.ok(game.clock < 61)
  }
  assert.match(game.detail, /Net$/)
  assert.equal(game.phase, 'Point')
  assert.equal(game.winner, null)
  const jumpers = game.players.filter((p) => p.pos.z > 0.5)
  assert.equal(jumpers.length, 2)
  const score = [...game.score]
  const { tick, ball, lastContact } = game
  let bounced = false
  const absorbed = new Set<number>()
  while (game.winner === null) {
    const heights = jumpers.map((p) => p.pos.z)
    game.step()
    assert.ok(game.tick - tick < 3 / dt)
    assert.deepEqual(game.score, score)
    assert.equal(game.lastContact, lastContact)
    assert.equal(game.ball, ball)
    assert.ok(ball.z >= radius)
    if (ball.z === radius && game.velocity.z > 0) bounced = true
    for (const [i, p] of jumpers.entries()) {
      assert.ok(Math.abs(p.pos.z - heights[i]) < 4 * dt)
      if (!p.pos.z && p.crouch > 0.65) absorbed.add(p.id)
    }
  }
  assert.equal(absorbed.size, 2)
  assert.ok(bounced)
  assert.equal(game.winner, scorer)
  assert.equal(game.phase, 'Match won')
  assert.equal(ball.z, radius)
  assert.deepEqual(game.velocity, point())
  for (const p of game.players) {
    assert.equal(p.pos.z, 0)
    assert.equal(p.leftFoot.z, 0)
    assert.equal(p.rightFoot.z, 0)
    assert.equal(Math.hypot(p.vx, p.vy), 0)
    assert.equal(p.action, null)
  }
  const end = JSON.stringify(game)
  for (let i = 0; i < 120; i++) game.step()
  assert.equal(JSON.stringify(game), end)
})
