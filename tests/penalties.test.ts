import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 as V } from 'three'
import { createGame, Shootout, winnerAfter } from '../src/arena/penalties'
import { control, randomSource } from '../src/arena/penalties/controller'
import { keeperPose, kickerPose, toe } from '../src/arena/penalties/motion'
import { Ball, dt, goalLine, halfWidth, height, radius, spot } from '../src/arena/penalties/physics'
import motor from '../src/arena/penalties/motor.json'
import report from '../src/arena/penalties/report.json'

test('an insurmountable lead ends regulation, sudden death always allows a reply', () => {
  assert.equal(winnerAfter([3, 0], 5), null)
  assert.equal(winnerAfter([3, 0], 6), 0)
  assert.equal(winnerAfter([1, 3], 6), null)
  assert.equal(winnerAfter([1, 3], 7), 1)
  assert.equal(winnerAfter([4, 3], 9), null)
  assert.equal(winnerAfter([4, 3], 10), 0)
  assert.equal(winnerAfter([4, 4], 10), null)
  assert.equal(winnerAfter([5, 4], 11), null)
  assert.equal(winnerAfter([5, 5], 12), null)
  assert.equal(winnerAfter([5, 5], 13), null)
  assert.equal(winnerAfter([5, 6], 14), 1)
})

test('the whole ball crosses forward between the posts and below the bar', () => {
  const start = new V(-0.2, 0, 1)
  assert.equal(goalLine(start, new V(radius, 0, 1)), null)
  assert.equal(goalLine(new V(1, 0, 1), start), null)
  const crossing = (y: number, z: number) => goalLine(new V(0, y, z), new V(0.3, y, z))
  assert.equal(crossing(0, radius)?.goal, true)
  for (const sign of [-1, 1]) {
    assert.equal(crossing(sign * (halfWidth - radius - 0.001), 1)?.goal, true)
    assert.equal(crossing(sign * (halfWidth - radius + 0.001), 1)?.goal, false)
  }
  assert.equal(crossing(0, height - radius + 0.001)?.goal, false)
  const interpolated = goalLine(new V(0.1, 3.5, 1), new V(0.2, 3.7, 1))
  assert.ok(interpolated?.goal && Math.abs(interpolated.y - 3.52) < 1e-9)
})

function towardFrame(y: number, z: number) {
  const ball = new Ball()
  ball.pos.set(-0.45, y, z)
  ball.velocity.set(24, 0, 0)
  ball.kicked = true
  for (let tick = 0; tick < 24 && !ball.crossing; tick++) ball.advance()
  return ball
}

test('frame impacts reverse a square shot but a glancing rebound stays live', () => {
  for (const side of [-1, 1]) {
    const post = towardFrame(side * 3.72, 1)
    assert.equal(post.frame, 'Post')
    assert.ok(post.velocity.x < 0 && !post.crossing)
    const glance = towardFrame(side * 3.57, 1)
    assert.equal(glance.frame, 'Post')
    assert.ok(glance.crossing?.goal && glance.velocity.y * side < 0)
    assert.equal(towardFrame(side * 3.5499, 1).frame, null)
    assert.equal(towardFrame(side * 3.5501, 1).frame, 'Post')
  }
  const bar = towardFrame(0, 2.5)
  assert.equal(bar.frame, 'Crossbar')
  assert.ok(bar.velocity.x < 0 && !bar.crossing)
  assert.equal(towardFrame(0, 2.8).crossing?.goal, false)
  assert.equal(towardFrame(4, 1).crossing?.goal, false)
})

test('the run-up ends in a planted left foot, boot contact, then ballistic flight', () => {
  const g = new Shootout(24)
  const start = new V().copy(g.players[0].pos)
  while (g.phase !== 'Plant' && g.clock < 3) g.step()
  assert.equal(g.phase, 'Plant')
  const plant = new V().copy(g.players[0].leftFoot!)
  assert.equal(plant.z, 0)
  assert.ok(start.distanceTo(g.players[0].pos) > 2.5)
  while (!g.football.kicked && g.clock < 3) {
    assert.equal(g.football.velocity.length(), 0)
    assert.deepEqual(g.ball.toArray(), [spot, 0, radius])
    assert.equal(g.players[1].leftFoot!.x, 0)
    assert.equal(g.players[1].rightFoot!.x, 0)
    g.step()
    assert.ok(plant.distanceTo(g.players[0].leftFoot!) < 1e-9)
  }
  assert.equal(g.phase, 'Strike')
  assert.ok(g.football.velocity.x > 17)
  assert.ok(g.ball.distanceTo(g.players[0].rightFoot!) < 0.3)
  const launch = g.football.velocity.clone()
  const origin = g.ball.clone()
  g.step()
  assert.ok(g.ball.x > origin.x && g.ball.z > origin.z)
  assert.ok(g.football.velocity.z < launch.z - 9.8 * dt)
  assert.ok(g.football.velocity.x < launch.x)
  for (let i = 0; i < 12; i++) g.step()
  assert.ok(g.players[0].rightFoot!.z > 0.45)
  assert.ok(plant.distanceTo(g.players[0].leftFoot!) < 1e-9)
})

test('the boot can miss and an external deflection changes the result', () => {
  const missed = new Shootout(12)
  missed.ball.y += 0.56
  while (!missed.history.length && missed.clock < 4) missed.step()
  assert.equal(missed.history[0].result, 'Miss')
  assert.equal(missed.football.kicked, false)
  assert.equal(missed.football.velocity.length(), 0)
  const g = new Shootout(1)
  while (!g.football.kicked && g.clock < 3) g.step()
  g.football.velocity.y = 10.5
  while (!g.history.length && g.clock < 5) g.step()
  assert.equal(g.history[0].result, 'Wide')
  assert.deepEqual(g.score, [0, 0])
})

test('a diving keeper blocks with the same moving palm used by the pose', () => {
  for (const sign of [-1, 1]) {
    const read = { y: sign * 2.4, z: 1.3, reaction: 0.1 }
    const before = keeperPose(1, 40 * dt, read)
    const dive = keeperPose(1, 41 * dt, read)
    const hand = sign < 0 ? dive.pose.leftHand : dive.pose.rightHand
    assert.ok(hand.y * sign > 1.8 && dive.pose.roll * sign > 0.5)
    const ball = new Ball()
    ball.pos.copy(hand)
    ball.pos.x -= 0.31
    ball.kicked = true
    ball.velocity.set(26, 0, 0)
    ball.advance(dive.parts, before.parts)
    assert.ok(ball.blocked && ball.velocity.x < 0)
    assert.equal(ball.crossing, null)
  }
})

test('high and low dives keep limbs above the turf through landing without jumps', () => {
  for (const y of [-3.3, -0.75, 0.75, 3.3])
    for (const z of [0.16, 1.1, 2.3]) {
      const read = { y, z, reaction: 0.1 }
      let previous = keeperPose(1, read.reaction, read)
      for (let tick = 13; tick < 165; tick++) {
        const current = keeperPose(1, tick * dt, read)
        for (const [j, part] of current.parts.entries()) {
          assert.ok(part.a.z >= 0 && part.b.z >= 0)
          assert.ok(part.b.distanceTo(previous.parts[j].b) < 0.15)
        }
        previous = current
      }
      const { pose } = previous
      assert.ok(pose.pelvis.z < 0.4 && pose.roll * Math.sign(y) > 1.4)
    }
})

test('runtime weights reproduce the best validation error across all 20 sessions', () => {
  assert.equal(report.sessions, 20)
  assert.equal(report.rounds.length, 20)
  const best = report.rounds.reduce((a, b) => (b.validationRmseM < a.validationRmseM ? b : a))
  assert.equal(motor.selectedSession, best.session)
  assert.equal(report.selectedSession, best.session)
  assert.equal(motor.validationRmseM, best.validationRmseM)
  const rng = randomSource(report.validationSeed)
  let squared = 0
  for (let i = 0; i < report.targetsPerSplit; i++) {
    const target = { y: (rng() - 0.5) * 6.8, z: 0.28 + 1.93 * rng(), speed: 15 + 4 * rng() }
    const command = control(target, motor)
    const ball = new Ball()
    ball.strike(toe(kickerPose(0, -dt, command)), toe(kickerPose(0, 0, command)))
    for (let tick = 0; tick < 120 && !ball.crossing; tick++) ball.advance(undefined, undefined, true)
    assert.ok(ball.crossing)
    squared += (target.y - ball.crossing.y) ** 2 + (target.z - ball.crossing.z) ** 2
  }
  assert.ok(Math.abs(Math.sqrt(squared / report.targetsPerSplit) - best.validationRmseM) < 1e-10)
  assert.notEqual(report.validationSeed, report.testSeed)
  assert.ok(report.testRmseM < report.baselineTestRmseM / 10)
})

test('the learned inverse controller places unseen clean strikes across the mouth', () => {
  for (const y of [-3.15, 0.35, 2.94])
    for (const z of [0.42, 1.98])
      for (const speed of [15.2, 18.6]) {
        const command = control({ y, z, speed }, motor)
        const ball = new Ball()
        ball.strike(toe(kickerPose(0, -dt, command)), toe(kickerPose(0, 0, command)))
        for (let tick = 0; tick < 120 && !ball.crossing; tick++) ball.advance()
        assert.ok(ball.crossing?.goal)
        assert.ok(Math.hypot(y - ball.crossing.y, z - ball.crossing.z) < 0.02)
      }
})

test('100 full games reproduce the report, alternate sides, score once and stop', () => {
  const results: Record<string, number> = {}
  const wins = [0, 0]
  let early = 0,
    suddenDeath = 0,
    deflectedIn = 0,
    frameIn = 0,
    kicks = 0
  for (let i = 0; i < 100; i++) {
    const game = new Shootout(8519 + 17011 * i)
    const tally: [number, number] = [0, 0]
    let count = 0
    while (game.winner === null && game.clock < 200) {
      const current = game.football
      const pos = game.ball.clone()
      game.step()
      if (game.football === current) assert.ok(pos.distanceTo(game.ball) < 0.31)
      assert.ok(game.ball.z >= radius - 1e-8)
      if (game.history.length === count) continue
      const shot = game.history[count]
      assert.equal(winnerAfter(tally, count), null)
      assert.equal(shot.team, count % 2)
      assert.ok(shot.launchSpeed > 16 && shot.launchSpeed < 31)
      assert.equal(shot.result === 'Goal', !!shot.crossing?.goal)
      if (shot.result === 'Goal') {
        tally[shot.team]++
        if (shot.blocked) deflectedIn++
        if (shot.frame) frameIn++
      }
      if (shot.result === 'Saved') assert.ok(shot.blocked)
      assert.deepEqual(game.score, tally)
      results[shot.result] = (results[shot.result] ?? 0) + 1
      count++
    }
    assert.ok(game.winner !== null)
    assert.equal(game.winner, winnerAfter(tally, count))
    assert.equal(game.phase, 'Final')
    assert.deepEqual(game.score, tally)
    if (count > 10) assert.equal(count % 2, 0)
    wins[game.winner]++
    kicks += count
    if (count < 10) early++
    if (count > 10) suddenDeath++
    const end = game.clock
    game.step()
    assert.equal(game.clock, end)
  }
  const expected = report.evaluation
  assert.ok(early && suddenDeath && early + suddenDeath < 100 && deflectedIn && frameIn)
  assert.equal(expected.games, 100)
  assert.deepEqual(wins, expected.wins)
  assert.equal(kicks, expected.kicks)
  assert.equal(early, expected.early)
  assert.equal(suddenDeath, expected.suddenDeath)
  assert.equal(deflectedIn, expected.deflectedIn)
  assert.equal(frameIn, expected.frameIn)
  assert.deepEqual(results, expected.outcomes)
})

test('the public factory replays every tick deterministically', () => {
  const a = createGame(17),
    b = createGame(17)
  while (a.winner === null && a.clock < 160) {
    a.step()
    b.step()
    assert.deepEqual(a.ball, b.ball)
    assert.equal(a.phase, b.phase)
  }
  assert.notEqual(a.winner, null)
  assert.deepEqual(a.score, b.score)
  assert.equal(a.winner, b.winner)
})
