import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HalfCourt, Player, dt, plays } from '../src/arena/half-court/game'
import { choosePlay, steer } from '../src/arena/half-court/team'

test('the 3v3 opening policy changes wings when the passing lane closes', () => {
  const { players, handler } = new HalfCourt()
  const wing = players[1]
  const defender = players[3]
  const count = () => {
    let n = 0
    for (let i = 0; i < 100; i++) {
      const pick = choosePlay(players, handler, () => (i + 0.5) / 100, 'Three-pointer')
      assert.equal(pick.play, 'Three-pointer')
      if (pick.receiver === wing) n++
    }
    return n
  }
  const before = count()
  defender.pos.copy(handler.pos).lerp(wing.pos, 0.5)
  const denied = count()
  defender.pos.copy(handler.pos).lerp(players[2].pos, 0.5)
  assert.ok(denied < before - 25)
  assert.ok(count() > before + 25)
})

test('the same check can open with any of the four finishes on either wing', () => {
  const { players, handler } = new HalfCourt()
  const choices = new Set<string>()
  const initial = players.map((p) => p.pos.clone())
  for (let i = 0; i < 200; i++) {
    const { receiver, play } = choosePlay(players, handler, () => (i + 0.5) / 200, null)
    assert.equal(receiver.team, handler.team)
    assert.notEqual(receiver, handler)
    choices.add(receiver.id + play)
  }
  assert.equal(choices.size, 2 * plays.length)
  assert.deepEqual(
    players.map((p) => p.pos),
    initial,
  )
})

test('the shared acceleration controller brakes at the target and anticipates closing speed', () => {
  const p = new Player(0),
    other = new Player(1)
  p.goal.set(4, 0, 0)
  p.velocity.set(3, 0, 0)
  other.pos.set(1.14, 0, 0)
  other.velocity.set(3, 0, 0)
  const coasting = steer(p, [p, other], 4.85)
  other.velocity.set(-3, 0, 0)
  const closing = steer(p, [p, other], 4.85)
  assert.ok(coasting.x > 0 && closing.x < 0)
  for (let i = 0; i < 240; i++) {
    const a = steer(p, [p], 4.85)
    assert.ok(a.length() <= 17 + 1e-8)
    p.velocity.addScaledVector(a, dt)
    p.pos.addScaledVector(p.velocity, dt)
  }
  assert.ok(p.pos.distanceTo(p.goal) < 0.01)
  assert.ok(p.velocity.length() < 0.05)
})
