import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from 'three'
import { renderedBodies } from '../public/embodiments/g1.json'
import { Athlete } from '../src/arena/half-court/rig'
import { Ball, HalfCourt, dt, forward, point, rim, radius } from '../src/arena/half-court/game'
import { gravity, playerMass } from '../src/arena/half-court/dynamics'
import { protectedShot, raisedHand } from '../src/arena/half-court/defense'
import { planRebound, groundForces, plantTicks } from '../src/arena/half-court/rebound'

test('the guard closes during the wing pass, the helper tags and the high guard rotates out', () => {
  const g = new HalfCourt()
  g.next = 'Drive & kick'
  const high = g.players[3]
  while (g.clock < 2 && g.phase !== 'swing') g.step()
  const wing = g.players[g.shooter.id + 3]
  const low = g.players.find((p) => p.team === 1 && p !== wing && p !== high)!
  const initial = wing.pos.distanceTo(g.shooter.pos)
  while (g.clock < 2 && g.passes === 0) g.step()
  assert.equal(g.passes, 1)
  assert.ok(wing.closeout > 0.9 && wing.pos.distanceTo(g.shooter.pos) < initial - 0.5)
  while (g.clock < 5 && g.phase !== 'swing') g.step()
  assert.ok(low.pos.length() < 1.6 && low.pos.distanceTo(g.shooter.pos) > 4)
  const start = high.pos.distanceTo(g.shooter.pos)
  while (g.clock < 6 && g.passes === 1) g.step()
  assert.equal(g.passes, 2)
  assert.ok(high.closeout > 0.9 && high.pos.distanceTo(g.shooter.pos) < start - 1.2)
  assert.ok(low.pos.x < -1.8 && low.pos.y * g.shooter.pos.y < 0)
  while (g.clock < 7 && g.phase !== 'flight') g.step()
  assert.equal(g.phase, 'flight')
  assert.ok(high.contest > 0.95 && high.pos.distanceTo(g.shooter.pos) < 1.5)
  assert.equal(low.contest, 0)
})

test('a late defender stays grounded instead of jumping from outside contest range', () => {
  const g = new HalfCourt()
  g.next = 'Three-pointer'
  while (g.clock < 5 && g.phase !== 'gather') g.step()
  assert.equal(g.phase, 'gather')
  const defender = g.players[g.shooter.id + 3]
  defender.pos.set(-2, 0, 0)
  defender.velocity.set(0, 0, 0)
  while (g.clock < 6 && g.phase === 'gather') {
    g.step()
    assert.equal(defender.jump, 0)
    assert.equal(defender.vertical, 0)
  }
  assert.ok(defender.velocity.length() > 1)
})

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
  for (const [play, seed] of [
    ['Layup', 14540],
    ['Dunk', 54901],
  ] as const) {
    const game = new HalfCourt(seed)
    const rig = new Athlete(new Map(renderedBodies.map((name) => [name, new Group()])))
    game.next = play
    let collision = false
    while (game.clock < 8 && game.phase !== 'rebound') {
      const count = game.ball.contacts
      game.step()
      const helper = game.players.find((p) => p.team !== game.team && p.blockSide === 0)
      if (helper) rig.pose(helper, game.clock)
      if (!collision && game.blocked && game.ball.contacts > count) {
        collision = true
        assert.ok(helper && helper.jump > 0.1 && helper.contest >= 0.75)
        const palm = point(helper, ...raisedHand(helper, play === 'Layup' ? -1 : 1))
        assert.ok(palm.distanceTo(game.ball.pos) < radius + 0.095)
        const side = play === 'Layup' ? 'right' : 'left'
        const wrist = rig.links.get(side + '_wrist_yaw_link')!
        const fingers = new Vector3(0.171, 0, 0)
          .applyQuaternion(wrist.quaternion)
          .add(wrist.position)
          .applyQuaternion(rig.group.quaternion)
          .add(rig.group.position)
        assert.ok(fingers.distanceTo(palm) < 0.025, 'rendered hand missed the simulated contact')
      }
    }
    assert.equal(game.phase, 'rebound')
    assert.ok(collision)
    assert.deepEqual(game.score, [0, 0])
  }
})

test('a guard can challenge the rising ball but must leave a bank or descending shot alone', () => {
  const ball = new Ball()
  ball.pos.set(-0.5, 0, rim + 0.12)
  ball.velocity.z = 1
  assert.equal(protectedShot(ball), false)
  ball.velocity.z = -1
  assert.equal(protectedShot(ball), true)
  ball.velocity.z = 1
  ball.pos.x = -0.12
  assert.equal(protectedShot(ball), true)
  ball.pos.x = -0.5
  ball.boardHit = true
  assert.equal(protectedShot(ball), true)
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
