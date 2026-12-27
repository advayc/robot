import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { Group, Vector3 } from 'three'
import { HalfCourt, dt, plays, rim, beyondArc, radius, arc } from '../src/arena/half-court/game'
import { gravity, mass, playerMass, palmForce } from '../src/arena/half-court/dynamics'
import motor from '../src/arena/half-court/finish.json'
import { Athlete } from '../src/arena/half-court/rig'

const { renderedBodies } = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
  renderedBodies: string[]
}
const links = new Map(renderedBodies.map((name) => [name, new Group()]))
for (const play of plays)
  test('half-court mechanics, ' + play, () => {
    const game = new HalfCourt(),
      rig = new Athlete(links)
    game.next = play
    const stages = new Set<string>()
    let lastWrist: Vector3 | undefined
    let lastElbow: Vector3 | undefined
    while (game.clock < 9 && game.phase !== 'clear') {
      const bodies = game.ball.contacts,
        v = game.ball.velocity.clone(),
        previous = game.ball.pos.clone(),
        free = game.phase === 'flight'
      game.step()
      stages.add(game.phase)
      const shooter = game.shooter
      if (
        game.phase === 'swing' ||
        game.phase === 'drive' ||
        game.phase === 'gather' ||
        game.phase === 'flight'
      ) {
        rig.pose(shooter, game.clock)
        const joint = (name: string) =>
          rig.links
            .get('right_' + name + '_link')!
            .position.clone()
            .applyQuaternion(rig.group.quaternion)
            .add(shooter.pos)
        const wrist = joint('wrist_yaw'),
          elbow = joint('elbow')
        if (lastWrist && lastElbow) {
          assert.ok(lastWrist.distanceTo(wrist) < 0.14, 'wrist jumps at ' + game.clock)
          assert.ok(lastElbow.distanceTo(elbow) < 0.17, 'elbow flips at ' + game.clock)
        }
        lastWrist = wrist
        lastElbow = elbow
        assert.ok(Math.abs(wrist.distanceTo(elbow) - 0.18428 * 1.61) < 1e-6)
        if (game.phase === 'flight' && game.time === 0) {
          const crown = rig.links.get('torso_link')!.position.z + 0.47 * 1.61
          assert.ok(game.release.z > crown, 'release above the visor')
          assert.ok(wrist.distanceTo(game.release) < 0.32)
          assert.ok(shooter.jump > 0.3)
          assert.equal(beyondArc(game.shotFrom), play === 'Three-pointer')
          if (play === 'Dunk') {
            assert.ok(game.release.z > rim + radius)
            assert.ok(game.ball.velocity.z < 0)
          } else assert.ok(game.ball.velocity.z > 0)
        }
      }
      if (free && bodies === game.ball.contacts && !game.ball.rimHit && !game.ball.bounces) {
        assert.ok(Math.abs(game.ball.velocity.z - v.z + 9.81 * dt) < 1e-9)
      }
      assert.ok(previous.distanceTo(game.ball.pos) < 0.13, 'discontinuous ball')
    }
    assert.deepEqual([...stages], ['check', 'swing', 'drive', 'gather', 'flight', 'rebound', 'clear'])
    assert.equal(game.ball.boardHit, play === 'Layup')
    assert.deepEqual(game.score, [play === 'Three-pointer' ? 3 : 2, 0])
    assert.equal(game.team, 1)
  })

test('release timing changes flight and misses stay live', () => {
  const attempts = [0.14, 0.79].map((t) => {
    const game = new HalfCourt()
    game.next = 'Three-pointer'
    while (game.clock < 8 && game.phase !== 'rebound') {
      if (game.phase === 'gather' && game.meter >= t) game.releaseShot()
      game.step()
    }
    assert.equal(game.phase, 'rebound')
    return game.score[0]
  })
  assert.deepEqual(attempts, [0, 3])
  assert.equal(beyondArc(new Vector3(-arc, 0, 0)), false)
  assert.equal(beyondArc(new Vector3(0, 6.8, 0)), true)
})

test('six players complete seeded games, with continuous possessions and a terminal score', () => {
  for (const seed of [4, 44, 711, 29134]) {
    const game = new HalfCourt(seed)
    const actions = new Set<string>()
    while (game.clock < 155 && game.phase !== 'final') {
      const pos = game.ball.pos.clone()
      game.step()
      if (game.phase === 'flight') actions.add(game.play)
      assert.ok(game.ball.pos.distanceTo(pos) < 0.13)
      for (const p of game.players)
        for (const other of game.players) {
          if (p.id < other.id) assert.ok(p.pos.distanceTo(other.pos) > 0.63, 'players collided')
        }
    }
    assert.equal(game.phase, 'final')
    assert.deepEqual([...actions].sort(), [...plays].sort())
    assert.ok(game.score[game.team] >= 11 && game.score[1 - game.team] < 11)
    const final = game.clock
    game.step()
    assert.equal(game.clock, final)
  }
})

test('all four releases transfer a bounded impulse from the airborne player', () => {
  for (const [i, play] of plays.entries()) {
    const game = new HalfCourt()
    game.next = play
    while (
      game.clock < 6 &&
      !(game.phase === 'gather' && Math.round(game.time / dt) === motor.release[i] - motor.contact)
    )
      game.step()
    assert.equal(game.phase, 'gather')
    const p = game.shooter
    const state = palmForce(game.ball, i, Math.sign(p.pos.y))
    assert.ok(state.length() > 1 && state.length() <= 84.0001)
    const momentum = () =>
      p.velocity
        .clone()
        .setZ(p.vertical)
        .multiplyScalar(playerMass)
        .addScaledVector(game.ball.velocity, mass)
    for (let k = 0; k < motor.contact; k++) {
      const before = momentum()
      const v = game.ball.velocity.clone()
      game.step()
      const impulse = game.ball.velocity.clone().sub(v)
      impulse.z += gravity * dt
      assert.ok((impulse.length() * mass) / dt < 87, 'actuator exceeded its force limit')
      const residual = momentum().sub(before)
      residual.z += (mass + playerMass) * gravity * dt
      assert.ok(residual.length() < 1e-9, 'palm and athlete impulses should cancel')
    }
    assert.equal(game.phase, 'flight')
    if (i < 2) {
      assert.ok(game.ball.omega < -10, 'overhand shot has backspin')
      assert.ok(game.release.z > 2.5)
    }
  }
})

test('losing contact at the gather and deflecting a released ball both prevent a basket', () => {
  for (const play of plays) {
    for (const when of ['gather', 'flight']) {
      const game = new HalfCourt()
      game.next = play
      while (game.clock < 6 && game.phase !== when) game.step()
      assert.equal(game.phase, when)
      if (when === 'gather') game.ball.pos.y += 0.57
      else game.ball.velocity.y += 5
      while (game.clock < 10 && game.phase !== 'rebound') game.step()
      assert.equal(game.phase, 'rebound')
      assert.deepEqual(game.score, [0, 0])
    }
  }
})

test('a full court possession includes a free pass, a real floor bounce and an unassisted rise', () => {
  const game = new HalfCourt()
  game.next = 'Layup'
  let pass = 0,
    bounces = 0,
    rising = 0
  while (game.clock < 5 && game.phase !== 'gather') {
    const { phase, ball } = game,
      v = ball.velocity.clone()
    game.step()
    if (phase === 'swing' && game.phase === 'swing' && game.time > 0.36) {
      assert.ok(Math.abs(ball.velocity.z - v.z + gravity * dt) < 1e-9)
      pass++
    }
    if (phase === 'drive' && v.z < 0 && ball.velocity.z > 0 && ball.pos.z === radius) {
      assert.ok(Math.abs(ball.velocity.z + (v.z - gravity * dt) * 0.76) < 1e-9)
      bounces++
    }
    if (phase === 'drive' && ball.pos.z < 0.77 && v.z > 0) {
      assert.ok(Math.abs(ball.velocity.z - v.z + gravity * dt) < 1e-9)
      rising++
    }
  }
  assert.ok(pass > 35 && bounces >= 1 && rising > 15)
})
