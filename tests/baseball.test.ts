import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 as V } from 'three'
import { createGame } from '../src/arena/baseball'
import { Baseball, radius } from '../src/arena/baseball/physics'
import { Playback } from '../src/arena/match/playback'

test('a moving barrel crosses the entire ball in one tick, a high barrel misses', () => {
  const pitch = (height: number) => {
    const ball = new Baseball()
    ball.position.set(-0.125, 0, 1)
    ball.velocity.set(30, 0, 0)
    const bat = (x: number) => ({
      knob: new V(x, -0.705, height),
      tip: new V(x, 0.155, height),
    })
    ball.step(bat(0.125), bat(-0.125))
    return ball
  }
  const hit = pitch(1)
  assert.ok(hit.contactPoint && hit.contactPoint.fraction > 0 && hit.contactPoint.fraction < 1)
  assert.ok(hit.velocity.x < -40 && hit.velocity.x > -43)
  const miss = pitch(1.1)
  assert.equal(miss.impact, null)
  assert.ok(miss.velocity.x > 29 && miss.position.x > 0.1)
})

test('the ball follows its spin after release, with drag in both directions', () => {
  const pitch = (spin: number) => {
    const ball = new Baseball()
    ball.position.set(-16.95, 0, 1.85)
    ball.velocity.x = 31
    ball.omega.y = spin
    for (let i = 0; i < 50; i++) ball.step()
    assert.ok(ball.velocity.x < 31 && ball.velocity.x > 26)
    assert.ok(Math.abs(ball.rotation.length() - 1) < 1e-8)
    return ball.position.z
  }
  const straight = pitch(0)
  assert.ok(pitch(-185) > straight + 0.15)
  assert.ok(pitch(185) < straight - 0.15)
})

test('swing decisions keep the incoming pitch identical and replay retains the actual impact', () => {
  const play = createGame(1)
  const take = createGame(1)
  take.configure('fastball', 'take')
  const replay = new Playback()
  for (let i = 0; i < 300; i++) {
    replay.record(play)
    play.step()
    take.step()
    if (!play.contact) {
      assert.deepEqual(play.ball, take.ball)
      continue
    }
    assert.ok(play.flight.impact && play.flight.impact.exit > 32)
    assert.equal(play.phase, 'Fair hit')
    assert.deepEqual(play.score, [0, 1])
    replay.record(play)
    const { fraction, position } = play.contact
    const actual = replay.sample(i + fraction)
    assert.ok(new V().copy(actual.ball).distanceTo(position) < 1e-7)
    const { leftHand, rightHand } = actual.players[1]
    const axis = new V().subVectors(rightHand!, leftHand!).normalize()
    const miss = new V().subVectors(position, leftHand!).cross(axis).length()
    assert.ok(Math.abs(miss - radius - 0.033) < 0.008)
    for (let j = 0; j < 15; j++) take.step()
    assert.equal(take.phase, 'Taken')
    assert.equal(take.flight.impact, null)
    assert.deepEqual(take.score, [1, 0])
    return
  }
  assert.fail('missing bat contact')
})

test('changes made during the delivery start on the next pitch', () => {
  const game = createGame(5)
  game.configure('fastball', 'take')
  for (let i = 0; i < 120; i++) game.step()
  game.configure('changeup', 'on-time')
  const events = new Set<string>()
  for (let i = 0; i < 2400 && game.winner === null; i++) {
    game.step()
    assert.ok(game.ball.z >= radius)
    events.add(game.phase)
  }
  for (const event of ['Fastball', 'Taken', 'Changeup', 'Fair hit']) assert.ok(events.has(event))
  assert.equal(game.winner, 1)
  assert.deepEqual(game.score, [1, 3])
  const end = game.clock
  game.step()
  assert.equal(game.clock, end)
})

test('auto practice has fair hits, fouls and misses across the seed bank', () => {
  const outcomes = new Set<string>()
  for (let seed = 1; seed <= 12; seed++) {
    const game = createGame(seed)
    while (game.winner === null && game.clock < 22) {
      game.step()
      if (game.phase === 'Foul' || game.phase === 'Fair hit') assert.ok(game.flight.impact)
      if (game.phase === 'Swing and miss') assert.equal(game.flight.impact, null)
      outcomes.add(game.phase)
    }
    assert.ok(game.winner !== null)
    assert.equal(game.score[game.winner], 3)
    assert.ok(game.score[0] + game.score[1] <= 5)
  }
  for (const event of ['Swing and miss', 'Foul', 'Fair hit']) assert.ok(outcomes.has(event))
})
