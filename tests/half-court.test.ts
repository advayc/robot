import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { Group, type Quaternion, Vector3 } from 'three'
import {
  HalfCourt,
  Player,
  dt,
  plays,
  rim,
  ring,
  point,
  beyondArc,
  radius,
  arc,
} from '../src/arena/half-court/game'
import { raisedHand } from '../src/arena/half-court/defense'
import { gravity, mass, playerMass, palmForce } from '../src/arena/half-court/dynamics'
import motor from '../src/arena/half-court/finish.json'
import { Athlete } from '../src/arena/half-court/rig'
import { CourtPlayback } from '../src/arena/half-court/playback'

const { renderedBodies } = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
  renderedBodies: string[]
}
const links = new Map(renderedBodies.map((name) => [name, new Group()]))

function ballSeat(rig: Athlete, side: string) {
  const wrist = rig.links.get(side + '_wrist_yaw_link')!
  return new Vector3(0.162, side === 'right' ? 0.134 : -0.134, 0)
    .applyQuaternion(wrist.quaternion)
    .add(wrist.position)
    .applyQuaternion(rig.group.quaternion)
    .add(rig.group.position)
}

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
          if (play === 'Layup' || play === 'Dunk') {
            const knee = (side: string) => rig.links.get(side + '_knee_link')!.position
            assert.ok(knee('right').x > knee('left').x + 0.3, 'missing lead knee drive')
          }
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

test('a chest pass transfers weight, reaches through the release and meets two open hands', () => {
  const game = new HalfCourt()
  game.next = 'Dunk'
  const sender = game.handler
  const passer = new Athlete(links)
  const receiver = new Athlete(links)
  let loaded = Infinity
  let extended = false
  while (game.clock < 2) {
    game.step()
    game.step()
    passer.pose(sender, game.clock)
    receiver.pose(game.shooter, game.clock)
    if (game.phase === 'swing') {
      const hip = passer.links.get('pelvis')!.position.z
      loaded = Math.min(loaded, hip)
      if (game.ball.pos.distanceTo(sender.pos) > 2 && hip > loaded + 0.07) {
        extended ||= ['left', 'right'].every((side) => {
          const wrist = passer.links.get(side + '_wrist_yaw_link')!.position
          return wrist.x > 0.58 && wrist.z > 1.6
        })
      }
    }
    if (game.phase !== 'drive') continue
    assert.ok(extended, 'passer dropped the arms while sending the ball')
    assert.ok(Math.abs(receiver.links.get('torso_link')!.rotation.z) > 0.25)
    for (const side of ['left', 'right']) {
      assert.ok(
        ballSeat(receiver, side).distanceTo(game.ball.pos) < 0.02,
        side + ' palm missed the catch',
      )
    }
    for (let frame = 0; frame < 6; frame++) {
      game.step()
      game.step()
      receiver.pose(game.shooter, game.clock)
      const torso = receiver.links.get('torso_link')!
      const elbow = receiver.links.get('left_elbow_link')!.position.clone()
      elbow.sub(torso.position).applyQuaternion(torso.quaternion.clone().invert())
      assert.ok(Math.hypot(elbow.x, elbow.y) > 0.2, 'guide elbow cut through the jersey')
    }
    return
  }
  assert.fail('opening pass never arrived')
})

function checkFootwork(interpolate: boolean) {
  const held: number[] = []
  let planted = 0,
    sliding = 0,
    runningSteps = 0
  for (const seed of [711, 1945]) {
    const game = new HalfCourt(seed)
    const rigs = game.players.map(() => new Athlete(links))
    const playback = new CourtPlayback()
    const previous = new Map<Group, { heel: Vector3; toe: Vector3 }>()
    const rotations = new Map<Group, Quaternion>()
    while (game.phase !== 'final' && game.clock < 150) {
      game.step()
      if (interpolate) playback.remember(game)
      game.step()
      // Exercise the rig directly. Samples have distinct Player
      // objects, which must still share foot contacts and arm history.
      const shown = interpolate ? playback.sample(game, 0.37) : game
      for (const p of shown.players) {
        const rig = rigs[p.id]
        rig.pose(p, shown.clock, shown.ball.pos)
        if (
          p === shown.handler &&
          p.dribble === 1 &&
          p.reach > 0.999 &&
          p.hand.distanceTo(shown.ball.pos) < 0.01
        ) {
          held.push(
            Math.min(...['right', 'left'].map((side) => ballSeat(rig, side).distanceTo(shown.ball.pos))),
          )
        }
        if (shown.phase === 'gather' && p === shown.handler && p.reach === 1) {
          assert.ok(
            ballSeat(rig, 'right').distanceTo(shown.ball.pos) < 0.02,
            'ball slipped on the gather',
          )
        }
        for (const side of ['left', 'right']) {
          for (const name of ['shoulder_roll', 'elbow', 'wrist_yaw', 'ankle_roll']) {
            const joint = rig.links.get(side + '_' + name + '_link')!
            const world = rig.group.quaternion.clone().multiply(joint.quaternion)
            const last = rotations.get(joint)
            if (last) assert.ok(world.angleTo(last) < Math.PI / 6, name + ' flipped at ' + game.clock)
            rotations.set(joint, world)
          }
          const ankle = rig.links.get(side + '_ankle_roll_link')!
          const sole = (x: number) =>
            new Vector3(x, 0, -0.057)
              .applyQuaternion(ankle.quaternion)
              .add(ankle.position)
              .applyQuaternion(rig.group.quaternion)
              .add(p.pos)
          const heel = sole(-0.106),
            toe = sole(0.229)
          const gap = Math.min(heel.z, toe.z)
          assert.ok(gap > -0.001, 'shoe went through the floor')
          if (!p.jump && p.velocity.length() > 2.5 && gap > 0.06) runningSteps++
          const last = previous.get(ankle)
          if (gap < 0.005 && !p.jump) {
            if (last) {
              // A pivot can move the heel or the toe while the other stays planted.
              const slip = Math.min(heel.distanceTo(last.heel), toe.distanceTo(last.toe)) / (2 * dt)
              planted++
              if (slip > 0.15) sliding++
            }
            previous.set(ankle, { heel, toe })
          } else previous.delete(ankle)
        }
      }
    }
    assert.equal(game.phase, 'final')
  }
  assert.ok(planted > 40000)
  held.sort((a, b) => a - b)
  assert.ok(
    held.length > 1000 && held[Math.floor(held.length * 0.95)] < 0.01,
    'dribble grip p95 must stay within 10 mm',
  )
  assert.ok(runningSteps > 5000, 'players must lift their feet while running')
  assert.ok(sliding / planted < 0.03, `${sliding} sliding contacts out of ${planted}`)
}

test('feet stay planted and arms turn continuously through two full games at 60 fps', () =>
  checkFootwork(false))
test('interpolated players preserve steps and joint history through two full games at 60 fps', () =>
  checkFootwork(true))

test('both hands secure a high rebound and carry the ball clear of the visor', () => {
  // A low rebound can now take another bounce. Use a seed with a high defensive catch.
  const game = new HalfCourt(1945)
  const rig = new Athlete(links)
  while (game.clock < 150 && game.phase !== 'final') {
    game.step()
    const p = game.handler
    if (game.phase !== 'clear' || game.time !== 0 || !p.spring || p.jump <= 0) continue
    const world = (name: string, local: Vector3) => {
      const link = rig.links.get(name + '_link')!
      return local
        .applyQuaternion(link.quaternion)
        .add(link.position)
        .applyQuaternion(rig.group.quaternion)
        .add(p.pos)
    }
    rig.pose(p, game.clock)
    for (const side of ['right', 'left']) {
      assert.ok(ballSeat(rig, side).distanceTo(game.ball.pos) < 0.005)
    }
    for (let i = 0; i < 42; i++) {
      game.step()
      rig.pose(p, game.clock)
      const head = world('torso', new Vector3(0.015, 0, 0.405 * 1.61))
      assert.ok(head.distanceTo(game.ball.pos) > radius + 0.11, 'ball clipped through the visor')
    }
    return
  }
  assert.fail('no high defensive rebound')
})

test('a fast loose ball bounces before a reachable two-hand pickup', () => {
  const game = new HalfCourt(711)
  const rig = new Athlete(links)
  let bounced = false
  while (game.clock < 13.3) {
    game.step()
    if (game.clock < 12.55) continue
    const p = game.players[2]
    rig.pose(p, game.clock, game.ball.pos)
    if (game.phase === 'rebound' && game.ball.pos.z === radius) bounced = true
    if (game.phase !== 'clear') continue
    assert.ok(bounced && game.ball.velocity.z > 0)
    assert.equal(game.handler, p)
    for (const side of ['left', 'right']) {
      assert.ok(ballSeat(rig, side).distanceTo(game.ball.pos) < 0.04)
    }
    return
  }
  assert.fail('no controlled pickup')
})

test('a higher landing needs more knee travel and a change of direction banks the torso', () => {
  const absorb = (height: number) => {
    const p = new Player(0)
    p.jump = height
    let peak = 0
    for (let tick = 0; tick < 110; tick++) {
      p.rise()
      peak = Math.max(peak, p.landingBend)
    }
    assert.equal(p.landingBend, 0)
    return peak
  }
  assert.ok(absorb(0.8) > 1.9 * absorb(0.2))
  const p = new Player(3)
  const rig = new Athlete(links)
  for (const side of [-1, 1]) {
    p.acceleration.set(0, side * 9.81, 0)
    rig.pose(p, 0)
    const roll = rig.links.get('torso_link')!.rotation.x
    assert.ok(roll * side < -0.15)
  }
})

test('a rotating helper yields around the net with the same hand used for deflections', () => {
  for (const side of [-1, 1]) {
    const guard = new Player(4)
    const rig = new Athlete(links)
    guard.pos.set(-0.14, -side * 0.16, 0)
    guard.jump = 0.71
    guard.guard = guard.contest = 1
    guard.blockSide = 0
    rig.pose(guard, 2.5, new Vector3(0, 0, 3.2))
    const wrist = rig.links.get((side === 1 ? 'left' : 'right') + '_wrist_yaw_link')!
    const tip = new Vector3(0.171, 0, 0)
      .applyQuaternion(wrist.quaternion)
      .add(wrist.position)
      .applyQuaternion(rig.group.quaternion)
      .add(guard.pos)
    assert.ok(tip.distanceTo(point(guard, ...raisedHand(guard, side))) < 0.01)
    assert.ok(tip.z > rim - 0.25 && Math.hypot(tip.x, tip.y) > ring + 0.06)
  }
})

test('a closing guard raises the ball-side hand and keeps the opposite arm wide', () => {
  const game = new HalfCourt()
  const p = game.players[3]
  const rig = new Athlete(links)
  p.yaw = Math.PI / 2
  p.closeout = 1
  let time = 0
  for (const side of [-1, 1, -1]) {
    const ball = p.pos.clone().add(new Vector3(-side, 1, 1.3))
    for (let tick = 0; tick < 30; tick++) rig.pose(p, (time += 2 * dt), ball)
    const right = rig.links.get('right_wrist_yaw_link')!.position
    const left = rig.links.get('left_wrist_yaw_link')!.position
    const [high, wide] = side > 0 ? [left, right] : [right, left]
    assert.ok(high.z > wide.z + 0.3)
    assert.ok(Math.abs(wide.y) > Math.abs(high.y) + 0.25)
  }
})
