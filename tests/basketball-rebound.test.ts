import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { HalfCourt, dt, forward } from '../src/arena/half-court/game'
import { gravity, playerMass } from '../src/arena/half-court/dynamics'
import { planRebound, groundForces, plantTicks } from '../src/arena/half-court/rebound'

test('a kick-out crosses the lane in free flight before the receiver shoots', () => {
  const game = new HalfCourt()
  while (game.clock < 30 && !(game.phase === 'swing' && game.passes === 1)) game.step()
  assert.equal(game.phase, 'swing')
  const { handler, shooter } = game
  assert.notEqual(handler, shooter)
  assert.ok(Math.sign(handler.pos.y) !== Math.sign(shooter.pos.y))
  const start = game.clock
  let free = 0
  while (game.phase === 'swing' && game.clock < start + 2) {
    const { z } = game.ball.velocity
    const t = game.time
    game.step()
    if (t > 0.34) {
      free++
      assert.ok(Math.abs(game.ball.velocity.z - z + gravity * dt) < 1e-9)
    }
  }
  assert.ok(free > 40)
  assert.equal(game.passes, 2)
  assert.equal(game.handler, shooter)
  assert.equal(game.play, 'Three-pointer')
})

test('the rotating low defender can physically turn away both finishes', () => {
  for (const play of ['Layup', 'Dunk'] as const) {
    const game = new HalfCourt(54901)
    game.next = play
    let collision = false
    while (game.clock < 8 && game.phase !== 'rebound') {
      const count = game.ball.contacts
      game.step()
      if (game.blocked && game.ball.contacts > count) {
        collision = true
        assert.ok(game.players.some((p) => p.team !== game.team && p.contest >= 0.75 && p.jump > 0.1))
      }
    }
    assert.equal(game.phase, 'rebound')
    assert.ok(collision)
    assert.deepEqual(game.score, [0, 0])
  }
})

test('a high offensive rebound requires a reachable ball and a new plant before the next shot', () => {
  const game = new HalfCourt()
  let caught = false,
    landed = false
  while (game.clock < 60) {
    const previous = game.phase
    const offense = game.team
    const speed = game.ball.velocity.clone()
    game.step()
    const p = game.handler
    if (previous === 'rebound' && game.phase === 'drive' && p.jump > 0.07) {
      assert.equal(game.team, offense)
      assert.ok(game.secondChance && game.reboundJump && p.spring)
      assert.equal(p, game.shooter)
      assert.ok(game.ball.pos.z > 2.3 && game.ball.velocity.z < 0)
      const delta = game.ball.pos.clone().sub(p.pos)
      const dir = forward(p.yaw)
      assert.ok(
        Math.hypot(
          delta.dot(dir),
          Math.abs(dir.x * delta.y - dir.y * delta.x) + 0.09,
          delta.z - 1.7 - p.jump,
        ) <= 0.75,
      )
      assert.ok(
        Math.abs(game.ball.velocity.z - speed.z + dt * gravity) < 1e-9,
        'catch must not reset velocity',
      )
      caught = true
    } else if (caught) {
      assert.notEqual(game.phase, 'clear')
      if (!p.jump && !p.vertical) landed = true
      if (game.phase === 'gather') {
        assert.ok(landed)
        assert.equal(p.landing, 0)
        return
      }
    }
  }
  assert.fail('no second chance from an airborne catch')
})

test('the rebound controller brakes or accelerates on the floor to meet moving targets', () => {
  const v = new Vector3(1.3, -0.45, 0)
  const t = 0.38,
    stance = plantTicks * dt
  for (const direction of [1, -1]) {
    const target = v
      .clone()
      .multiplyScalar(t)
      .add(new Vector3(direction * 0.34, 0.08, 0))
    const { a, normal } = groundForces(target, v, t, 0.46)
    assert.ok(normal >= 1900 && normal <= 4300 && a.length() <= 17.0001)
    const pos = new Vector3(),
      velocity = v.clone()
    let vertical = 0
    for (let i = 0; i < plantTicks; i++) {
      velocity.addScaledVector(a, dt)
      pos.addScaledVector(velocity, dt)
      vertical += (normal / playerMass - gravity) * dt
    }
    const flight = t - stance
    pos.addScaledVector(velocity, flight)
    assert.ok(pos.distanceTo(target) < 0.1)
    assert.ok(Math.abs(vertical * flight - (gravity * flight ** 2) / 2 - 0.46) < 0.05)
  }
  assert.equal(planRebound(new Vector3(5, 4, 2.8), new Vector3(), v, t), undefined)
})
