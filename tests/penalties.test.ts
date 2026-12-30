import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 as V } from 'three'
import { assessGait, leg } from '../scripts/fit-penalty-gait'
import { createGame, Shootout, winnerAfter } from '../src/arena/penalties'
import { control, randomSource } from '../src/arena/penalties/controller'
import { keeperPose, kickerPose, plantTime, toe } from '../src/arena/penalties/motion'
import { Playback } from '../src/arena/match/playback'
import { goalNet } from '../src/arena/penalties/net'
import {
  Ball,
  dt,
  goalLine,
  halfWidth,
  height,
  netDepth,
  radius,
  spot,
} from '../src/arena/penalties/physics'
import gait from '../src/arena/penalties/gait.json'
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

test('the trained stride stays in reach and each landing holds without skating', () => {
  for (const yaw of [-0.395, 0.37])
    for (const lift of [0.065, 0.21, 0.39])
      for (const speed of [14.8, 18, 21.7]) {
        const cmd = { yaw, lift, speed }
        const approach = new V(Math.cos(yaw - 0.44), Math.sin(yaw - 0.44), 0)
        const landings = []
        let previous = kickerPose(0, -210 * dt, cmd)
        for (let i = -209; i <= 120; i++) {
          const p = kickerPose(0, i * dt, cmd)
          assert.ok(p.pelvis.z > 1.035 && p.pelvis.z < 1.18)
          assert.ok(p.pelvis.distanceTo(previous.pelvis) < 4.35 * dt)
          for (const side of ['left', 'right'] as const) {
            const foot = side === 'left' ? 'leftFoot' : 'rightFoot'
            const angle = side === 'left' ? p.leftFootPitch : p.rightFootPitch
            // Bounds of the scaled G1 boot relative to the centre of its sole.
            const clearance = p[foot].z - (angle > 0 ? 0.165 : -0.144) * Math.sin(angle)
            assert.ok(clearance >= -1e-9)
            assert.ok(leg(p, side).reach < (0.306 + 0.31757) * 1.48 - 0.0003)
            if (p[foot].z === 0) {
              if (previous[foot].z > 0) landings.push(side)
              else assert.ok(p[foot].distanceTo(previous[foot]) < 1e-9)
            }
          }
          for (const joint of ['leftHand', 'rightHand', 'leftElbow', 'rightElbow'] as const)
            assert.ok(p[joint].distanceTo(previous[joint]) < 8.1 * dt)
          if (i >= -140 && i < -55) {
            const feet = p.rightFoot.dot(approach) - p.leftFoot.dot(approach)
            const arms = p.leftHand.dot(approach) - p.rightHand.dot(approach)
            if (Math.abs(feet) > 0.15) assert.ok(arms * feet > 0)
          }
          previous = p
        }
        assert.deepEqual(landings, ['left', 'right', 'left', 'right', 'left', 'right', 'left', 'right'])
        assert.deepEqual(previous, kickerPose(0, 1.5, cmd))
      }
})

test('the downswing accelerates through a locked plant and powers the shot', () => {
  const cmd = { speed: 18, lift: 0.18, yaw: 0 }
  const pose = (tick: number) => kickerPose(0, tick * dt, cmd)
  const speed = (tick: number) => toe(pose(tick)).distanceTo(toe(pose(tick - 1))) / dt
  const plant = kickerPose(0, plantTime, cmd)
  assert.ok(plant.leftFoot.distanceTo(new V(spot - 0.1, 0.33, 0)) < 1e-10)
  assert.ok(plant.torsoYaw - plant.yaw > 0.35)
  assert.ok(plant.leftHand.y - plant.pelvis.y > 0.7)
  assert.ok(plant.rightFoot.z > 0.45 && plant.rightFootPitch > 1.1)
  assert.ok(leg(plant, 'right').angle < 100)
  assert.ok(leg(pose(0), 'right').angle > 150)
  assert.ok(leg(pose(0), 'left').angle > 130)
  assert.ok(speed(-5) < speed(-2) && speed(-2) < speed(0) && speed(0) > speed(5))
  assert.ok(pose(12).rightFoot.x > spot + 0.8 && pose(12).rightFoot.z > 0.55)
  const launch = (bootSpeed: number) => {
    const swing = { ...cmd, speed: bootSpeed }
    const ball = new Ball()
    ball.strike(toe(kickerPose(0, -dt, swing)), toe(kickerPose(0, 0, swing)))
    return ball.velocity.length()
  }
  assert.ok(launch(20) > launch(16) + 5)
})

test('exported gait reproduces the probe measured after 20 training rounds', () => {
  const { motion } = report
  assert.equal(motion.rounds.length, 20)
  assert.ok(motion.loss < motion.initialLoss / 10)
  const actual = assessGait(motion.probe, gait)
  for (const key of Object.keys(actual) as (keyof typeof actual)[])
    assert.ok(Math.abs(actual[key] - motion.after[key]) < 1e-9)
  assert.ok(actual.armRmseM < motion.before.armRmseM / 3)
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
    assert.equal(ball.parry?.side, sign)
    const t = 49 * dt
    const free = keeperPose(1, t, read).pose
    const impact = keeperPose(1, t, read, undefined, { ...ball.parry!, elapsed: 8 * dt }).pose
    const glove = sign < 0 ? 'leftHand' : 'rightHand'
    assert.ok(impact[glove].x - free[glove].x > 0.035)
  }
})

test('the support leg stays planted while impact slows the striking boot', () => {
  for (const lift of [0.065, 0.21, 0.39]) {
    const swing = { yaw: 0.2, lift, speed: 19.5 }
    const free = (t: number) => kickerPose(0, t, swing)
    const ball = new Ball()
    ball.strike(toe(free(-dt)), toe(free(0)))
    assert.ok(
      ball.bootRecoil.clone().multiplyScalar(3.2).addScaledVector(ball.velocity, 0.43).length() < 1e-9,
    )
    for (let tick = 1; tick <= 35; tick++) {
      const t = tick * dt
      const contact = kickerPose(0, t, swing, gait, undefined, ball.bootRecoil)
      assert.deepEqual(contact.leftFoot, free(t).leftFoot)
      assert.ok(leg(contact, 'right').reach < 0.9226)
      assert.ok(contact.rightFoot.z >= 0)
      if (tick === 5) assert.ok(contact.rightFoot.x < free(t).rightFoot.x - 0.04)
      if (tick >= 22) assert.deepEqual(contact.rightFoot, free(t).rightFoot)
    }
  }
})

test('the keeper steps, drives off the far leg, then leaves the ground without steering', () => {
  for (const side of [-1, 1]) {
    const near = side === 1 ? 'rightFoot' : 'leftFoot'
    const far = side === 1 ? 'leftFoot' : 'rightFoot'
    for (const z of [0.3, 2.2]) {
      const at = (t: number) => keeperPose(1, t, { y: 3.2 * side, z, reaction: 0 }).pose
      const set = at(0)
      const step = at(0.04)
      const plant = at(0.09)
      assert.ok(step[near].z > 0.025)
      assert.deepEqual(plant[far], set[far])
      assert.equal(plant[near].z, 0)
      assert.ok(plant[far].distanceTo(plant[near]) > 0.82)
      assert.ok(at(0.13)[far].z > 0)
      assert.deepEqual(plant[near], at(0.15)[near])
      assert.ok(at(0.18)[near].z > 0)
      for (let t = 0.18; t < 0.39; t += dt) {
        const acceleration = at(t - dt)
          .pelvis.add(at(t + dt).pelvis)
          .addScaledVector(at(t).pelvis, -2)
        assert.ok(acceleration.divideScalar(dt ** 2).distanceTo(new V(0, 0, -9.81)) < 1e-8)
      }
    }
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
          assert.ok(part.b.distanceTo(previous.parts[j].b) < 0.12)
        }
        for (const j of [2, 8]) {
          const parts = current.parts
          assert.ok(parts[j].a.distanceTo(parts[j + 1].b) < 0.68)
          assert.ok(parts[j + 3].a.distanceTo(parts[j + 4].b) < 0.922)
          assert.deepEqual(parts[j].b, j === 2 ? current.pose.leftElbow : current.pose.rightElbow)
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
    totalSpeed = 0,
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
      totalSpeed += shot.launchSpeed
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
  assert.equal(+((3.6 * totalSpeed) / kicks).toFixed(2), expected.meanKmh)
  assert.ok(expected.meanKmh > 87)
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

test('the net gives under a scored shot and unloads without adding rebound energy', () => {
  const grid = goalNet()
  const knots = grid.mesh.geometry.getAttribute('position')
  const rest = knots.array.slice()
  const shot = new Ball()
  shot.kicked = true
  shot.pos.set(-0.15, 0.37, 1.12)
  shot.velocity.set(23, 0, 0)
  let furthest = 0,
    framesLoaded = 0
  const impact = new V()
  for (let i = 0; i < 95; i++) {
    shot.advance()
    assert.ok(shot.crossing?.goal || shot.pos.x <= radius)
    if (shot.pos.x > furthest) {
      impact.copy(shot.pos)
      furthest = shot.pos.x
    }
    if (shot.pos.x + radius > netDepth) framesLoaded++
  }
  assert.ok(furthest > netDepth + 0.27 && furthest < netDepth + 0.6)
  assert.ok(framesLoaded > 10)
  assert.ok(shot.velocity.x < 0 && shot.velocity.x > -5)
  grid.update(impact, false)
  assert.deepEqual(knots.array, rest, 'a wide shot cannot stretch the inside of the net')
  grid.update(impact, true)
  let bulge = 0
  for (let i = 0; i < knots.count; i++) {
    bulge = Math.max(bulge, knots.getX(i))
    if (rest[i * 3] === 0) assert.equal(knots.getX(i), 0, 'post anchor moved')
  }
  assert.ok(Math.abs(bulge - (furthest + radius)) < 0.025)
  grid.update(shot.pos, true)
  assert.deepEqual(knots.array, rest)
})

test('the keeper braces and rises after landing and the scorer reacts only to a judged goal', () => {
  for (const seed of [1, 2, 5, 9, 20]) {
    const game = new Shootout(seed),
      replay = new Playback()
    const keeper = game.players[1]
    let lowest = keeper.pelvis!.z,
      raised = 0,
      braced = false,
      netFrames = 0
    for (let tick = 0; tick < 460; tick++) {
      const previous = game.players[1]
      game.step()
      if (game.kicker !== 0) break
      replay.record(game)
      if (!game.history.length) continue
      const p = game.players[1]
      lowest = Math.min(lowest, p.pelvis!.z)
      for (const key of [
        'rightElbow',
        'leftElbow',
        'rightHand',
        'leftHand',
        'rightFoot',
        'leftFoot',
      ] as const) {
        assert.ok(p[key]!.z >= 0)
        assert.ok(new V().copy(previous[key]!).distanceTo(p[key]!) < 0.12, key + ' jumped on landing')
      }
      const palm = p.roll! > 0 ? p.rightHand! : p.leftHand!
      if (palm.z < 0.105) braced = true
      raised = Math.max(raised, game.players[0].rightHand!.z)
      if (game.netted) netFrames++
    }
    const end = replay.sample(replay.length - 1)
    const scored = game.history[0].result === 'Goal'
    assert.equal(raised > 1.48, scored)
    assert.equal(end.netted, scored)
    assert.equal(netFrames > 0, scored)
    assert.ok(lowest < 0.34 && braced)
    assert.ok(end.players[1].pelvis!.z > lowest + 0.1)
    assert.ok(Math.abs(end.players[1].roll!) < 1)
  }
})
