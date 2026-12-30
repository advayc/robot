import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Point, Side } from '../src/arena/match/contract'
import { createGame, Volleyball } from '../src/arena/volleyball'
import {
  advance,
  court,
  descent,
  dt,
  facing,
  landing,
  launch,
  netFault,
  other,
  point,
  predict,
  radius,
  won,
} from '../src/arena/volleyball/flight'
import { Athlete, atPalm, contactFraction, sweep, type Stroke } from '../src/arena/volleyball/motion'
import exported from '../src/arena/volleyball/policy.json'
import report from '../src/arena/volleyball/training.json'

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

test('a free serve follows the same drag and gravity model as the intercept predictor', () => {
  const origin = point(-7.3, -1.2, 2.575)
  const target = point(6.05, 2.88, radius)
  const duration = 142 * dt
  const v = launch(origin, target, duration)
  const p = { ...origin },
    velocity = { ...v }
  const t = descent(origin, v, 1.05)
  assert.ok(t > 0 && t < duration)
  assert.ok(Math.abs(predict(origin, v, t).z - 1.05) < 0.001)
  for (let step = 1; step <= 142; step++) {
    advance(p, velocity)
    assert.ok(distance(p, predict(origin, v, step * dt)) < 1e-9)
  }
  assert.ok(distance(p, target) < 1e-9)
  assert.ok(velocity.x < v.x && velocity.z < 0)
})

test('swept tests distinguish blocks, clearances, tape, and antenna faults', () => {
  const high = court.netHeight + radius + 0.01
  assert.equal(netFault(point(-0.2, 1, high), point(0.2, 1, high)), null)
  assert.equal(netFault(point(-0.2, 0, high - 0.03), point(0.2, 0, high - 0.03)), 'Net')
  assert.equal(netFault(point(0.15, 0, 1.5), point(-0.15, 0, 1.3)), 'Net')
  assert.equal(netFault(point(0.15, 4, 3), point(-0.15, 4, 3)), 'Antenna')
  const t = contactFraction(point(-0.25, 0, 2.5), point(0.25, 0, 2.5), point(0, 0, 2.5))
  assert.ok(Math.abs(t - 0.194) < 1e-9)
  assert.ok(contactFraction(point(-0.25, 0, 2.5), point(0.25, 0, 2.5), point(0, 0.16, 2.5)) > 1)
})

test('a moving forearm catches a crossing that misses both palms and both frame endpoints', () => {
  const a = point(-0.3, 0, 1),
    b = point(0.3, 0, 1)
  const hand0 = point(0.1, 0.22, 1),
    hand1 = point(-0.1, 0.22, 1)
  const arm0 = point(0.1, -0.06, 1),
    arm1 = point(-0.1, -0.06, 1)
  assert.equal(sweep(a, b, hand0, hand1), Infinity)
  const t = sweep(a, b, hand0, hand1, arm0, arm1)
  assert.ok(Math.abs(t - (0.4 - radius - 0.048) / 0.8) < 1e-8)
  assert.equal(sweep(a, b, hand0, hand1, point(0.1, 0.16, 1), point(-0.1, 0.16, 1)), Infinity)
})

test('lines count in, a touch out loses the rally, and extended games have no cap', () => {
  assert.deepEqual(landing(point(-7, -4, radius), 0), { winner: 1, out: false })
  assert.deepEqual(landing(point(7, 4, radius), 1), { winner: 0, out: false })
  assert.deepEqual(landing(point(7.001, 3, radius), 0), { winner: 1, out: true })
  assert.deepEqual(landing(point(-4, -4.001, radius), 1), { winner: 0, out: true })
  assert.equal(won([14, 0], 0), false)
  assert.equal(won([15, 13], 0), true)
  assert.equal(won([15, 14], 0), false)
  assert.equal(won([31, 32], 1), false)
  assert.equal(won([31, 33], 1), true)
})

test('same seeds produce identical matches and distinct seeds produce different serves', () => {
  const a = createGame(7),
    b = createGame(7),
    c = createGame(11)
  for (let i = 0; i < 210; ++i) {
    a.step()
    b.step()
    c.step()
  }
  assert.equal(a.clock, 210 / 120)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a.ball, c.ball)
})

test('a late dig cannot reach through the torso to intercept a ball behind it', () => {
  for (const team of [0, 1] as const) {
    const p = new Athlete(team, 0)
    const f = facing(team)
    p.pos.x = -4 * f
    const ball = point(p.pos.x - 0.12 * f, 0, 0.83)
    p.prepare('Dig', ball, 1, 0.9)
    p.pose(1, ball, false)
    for (const palm of [p.leftHand, p.rightHand]) {
      assert.ok(f * (palm.x - p.pos.x) > 0)
      assert.equal(atPalm(ball, palm), false)
    }
  }
})

test('a tied game at 14 continues through a one-point lead', () => {
  const game = new Volleyball(20)
  game.score[0] = game.score[1] = 14
  let reachedMatchPoint = false
  while (game.winner === null) {
    game.step()
    assert.ok(game.clock < 600)
    if (game.score[0] + game.score[1] === 29) {
      reachedMatchPoint = true
      assert.equal(game.winner, null)
    }
  }
  assert.ok(reachedMatchPoint)
  assert.equal(game.score[game.winner] - game.score[other(game.winner)], 2)
})

test('complete games use reachable strokes, legal sequences, rotation, and one point per rally', () => {
  const strokes = new Set<Stroke>()
  const reasons = new Set<string>()
  const servers = new Set<number>()
  const winners = new Set<Side>()
  let fastest = 0,
    longest = 0
  for (const seed of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const g = new Volleyball(seed)
    assert.equal(g.players.length, 6)
    let last = g.lastContact
    let serveTeam = g.serving
    const server = [1, 4]
    let points = 0
    let rally = 0
    while (g.winner === null) {
      const before = { ...g.ball }
      const flight = g.phase !== 'Service' && g.phase !== 'Point'
      const free = flight && predict(before, g.velocity, dt)
      g.step()
      assert.ok(g.clock < 1200 && g.ball.z >= radius)
      if (free && points === g.score[0] + g.score[1] && g.lastContact?.tick !== g.tick) {
        assert.ok(distance(g.ball, free) < 1e-9, 'no in-flight steering between actual touches')
      }
      if (g.tick % 12 === 0) {
        for (const p of g.players) {
          assert.ok(p.pos.x * facing(p.team) < -0.3)
          assert.ok(p.pos.z >= 0 && p.pos.z <= 0.66)
          assert.ok(p.crouch >= 0 && p.crouch <= 1)
          assert.ok(distance(p.shoulder(1), p.leftHand) < 0.686)
          assert.ok(distance(p.shoulder(-1), p.rightHand) < 0.686)
          for (const q of g.players) {
            if (q.id > p.id) assert.ok(distance(p.pos, q.pos) > 0.6, 'separate player stances')
          }
        }
      }
      const hit = g.lastContact
      if (hit && hit.tick === g.tick) {
        const p = g.players[hit.player]
        ++rally
        strokes.add(hit.kind)
        if (hit.kind === 'Block' || hit.kind === 'Receive' || hit.kind === 'Dig') {
          assert.ok(free && hit.fraction >= 0 && hit.fraction <= 1)
          const f = p.intercept(before, free)
          assert.ok(Math.abs(hit.fraction - f) < 1e-7)
          for (const k of ['x', 'y', 'z'] as const)
            assert.ok(Math.abs(hit.position[k] - before[k] - (free[k] - before[k]) * f) < 1e-7)
          const palmDistance = (a: Point, b: Point) =>
            distance(
              hit.position,
              point(a.x + f * (b.x - a.x), a.y + f * (b.y - a.y), a.z + f * (b.z - a.z)),
            )
          assert.ok(
            Math.min(
              palmDistance(p.previousLeft, p.leftHand),
              palmDistance(p.previousRight, p.rightHand),
            ) <=
              radius + 0.048 + 0.28 + 1e-8,
          )
        } else {
          assert.ok(
            Math.min(distance(hit.position, p.leftHand), distance(hit.position, p.rightHand)) <=
              radius + 0.048 + 1e-8,
            'the ball overlaps a reachable palm at impact',
          )
          assert.ok(
            contactFraction(before, hit.position, p.leftHand) <= 1 + 1e-8 ||
              contactFraction(before, hit.position, p.rightHand) <= 1 + 1e-8,
            'actual palm intersection',
          )
        }
        if (hit.kind === 'Serve') {
          assert.equal(rally, 1)
          assert.equal(p.team, serveTeam)
          assert.equal(p.id, server[p.team])
          assert.ok(Math.abs(p.pos.x) > court.length / 2)
          servers.add(p.id)
        } else {
          assert.ok(last)
          assert.notEqual(hit.player, last.player)
          const same = p.team === g.players[last.player].team
          if (hit.kind === 'Receive') assert.ok(!same && last.kind === 'Serve')
          if (hit.kind === 'Dig') assert.ok(!same && (last.kind === 'Spike' || last.kind === 'Block'))
          if (hit.kind === 'Set') assert.ok(same && (last.kind === 'Receive' || last.kind === 'Dig'))
          if (hit.kind === 'Block')
            assert.ok(!same && last.kind === 'Spike' && hit.position.z > court.netHeight)
          if (hit.kind === 'Spike') {
            assert.ok(same && last.kind === 'Set')
            fastest = Math.max(fastest, Math.hypot(hit.velocity.x, hit.velocity.y, hit.velocity.z))
          }
        }
        if (['Serve', 'Block', 'Spike'].includes(hit.kind)) assert.ok(p.pos.z > 0.4)
        if (hit.kind === 'Dig') {
          // A blocked shot can meet the forearms at chest height while
          // the attacker is still absorbing its two-foot landing.
          assert.equal(p.pos.z, 0)
          assert.ok(p.crouch > (hit.position.z >= 1 ? 0.7 : 0.9))
        }
        last = hit
      }
      if (g.score[0] + g.score[1] !== points) {
        assert.equal(g.score[0] + g.score[1], ++points)
        assert.ok(last && rally > 0)
        const reason = g.detail.split(' · ')[1]
        reasons.add(reason)
        const team = g.players[last.player].team
        const scorer =
          reason === 'Net' || reason === 'Antenna' ? other(team) : landing(g.ball, team).winner
        assert.equal(g.serving, scorer)
        if (scorer !== serveTeam) server[scorer] = scorer * 3 + ((server[scorer] + 1) % 3)
        assert.equal(g.winner, null, 'finish the landing and let the ball settle before freezing')
        assert.equal(g.phase, 'Point')
        serveTeam = scorer
        longest = Math.max(longest, rally)
        rally = 0
        last = null
      }
    }
    winners.add(g.winner)
    assert.equal(g.stats.Serve, points)
    assert.ok(won(g.score, g.winner))
    const end = JSON.stringify(g)
    for (let i = 0; i < 120; ++i) g.step()
    assert.equal(JSON.stringify(g), end)
  }
  assert.equal(strokes.size, 6)
  assert.equal(servers.size, 6)
  assert.equal(winners.size, 2)
  assert.ok(fastest > 16 && longest >= 12)
  for (const reason of ['Ace', 'Kill', 'Stuff block', 'Out', 'Net'])
    assert.ok(reasons.has(reason), reason)
})

test('the runtime uses the final trained policy and the report separates evaluation seeds', () => {
  const { training, heldOut } = report
  assert.equal(training.rounds, 20)
  assert.equal(training.log.length, 20)
  assert.equal(training.matches, training.rounds * training.population * training.gamesPerCandidate)
  assert.deepEqual(training.log.at(-1)?.mean, exported)
  assert.deepEqual(new Volleyball(1).policy, exported)
  assert.ok(
    training.log.every(
      (round) => round.startSeed + training.gamesPerCandidate <= heldOut.trained.startSeed,
    ),
  )
  assert.equal(heldOut.baseline.startSeed, heldOut.trained.startSeed)
  assert.equal(heldOut.baseline.games, heldOut.trained.games)
  assert.ok(heldOut.trained.reward > heldOut.baseline.reward)
})

test('a full replay keeps support soles fixed and both boots clear through every cut and jump', () => {
  const game = new Volleyball(7)
  const sample = (p: Athlete) => ({
    height: p.pos.z,
    feet: [
      { ...p.leftFoot, yaw: p.leftFootYaw },
      { ...p.rightFoot, yaw: p.rightFootYaw },
    ],
  })
  const last = game.players.map(sample)
  let plants = 0,
    takeoffs = 0,
    landings = 0
  while (game.winner === null) {
    game.step()
    assert.ok(game.tick <= 120 * 1200)
    for (const p of game.players) {
      const before = last[p.id],
        next = sample(p)
      last[p.id] = next
      const [left, right] = next.feet
      assert.ok(Math.hypot(left.x - right.x, left.y - right.y) > 0.18)
      if (!next.height) assert.equal(Math.min(left.z, right.z), 0)
      if (!before.height && next.height) takeoffs++
      if (before.height && !next.height) landings++
      for (let i = 0; i < 2; ++i) {
        const old = before.feet[i],
          foot = next.feet[i]
        const travel = distance(old, foot)
        assert.ok(foot.z >= next.height && travel < 0.145)
        if (!old.z && !foot.z) {
          assert.equal(travel, 0)
          assert.equal(old.yaw, foot.yaw)
          // A fixed target still skates if the G1 leg has to clamp its reach.
          const offset = (i ? -1 : 1) * (0.06445 + 0.052) * 1.48
          const dx = foot.x - 0.031 * 1.48 * Math.cos(foot.yaw) - p.pos.x + offset * Math.sin(p.yaw)
          const dy = foot.y - 0.031 * 1.48 * Math.sin(foot.yaw) - p.pos.y - offset * Math.cos(p.yaw)
          const dz = 1.1 - 0.32 * p.crouch - (0.1027 + 0.03047 + 0.0355) * 1.48
          assert.ok(Math.hypot(dx, dy, dz) < (0.306 + 0.31757) * 1.48)
          plants++
        }
        if (!!before.height !== !!next.height) {
          assert.ok(travel < 0.035 && p.crouch < 0.11)
          assert.ok(Math.abs(i ? p.rightFootPitch : p.leftFootPitch) < 0.01)
        }
      }
    }
  }
  assert.ok(plants > 250000 && takeoffs > 100 && landings === takeoffs)
  assert.equal(game.tick, 43915)
  assert.deepEqual(game.score, [15, 13])
})

test('jump strokes extend from a loaded stance, drive through contact and absorb touchdown', () => {
  for (const team of [0, 1] as const) {
    for (const kind of ['Serve', 'Spike', 'Block'] as const) {
      const p = new Athlete(team, 0)
      const f = facing(team)
      const target = point(-f, 0, kind === 'Serve' ? 2.575 : kind === 'Spike' ? 2.72 : 2.56)
      p.prepare(kind, target, 1, 0)
      Object.assign(p.pos, p.aim)
      let hip = 0,
        velocity = 0,
        load = 0,
        absorption = 0
      for (let tick = 0; tick <= 210; ++tick) {
        const previous = p.rightHand
        const wasAirborne = p.pos.z > 0
        p.move(tick * dt)
        p.pose(tick * dt, target, false)
        const height = 1.1 + p.pos.z - 0.32 * p.crouch
        const speed = (height - hip) / dt
        const airborne = p.pos.z > 0
        if (wasAirborne !== airborne) {
          assert.ok(Math.abs(speed - velocity) < 0.35)
          assert.ok(Math.abs(speed) > 2.8)
        }
        hip = height
        velocity = speed
        if (tick < 120) load = Math.max(load, p.crouch)
        else absorption = Math.max(absorption, p.crouch)
        if (kind !== 'Block' && (tick === 120 || tick === 121)) {
          assert.ok((f * (p.rightHand.x - previous.x)) / dt > 5.5)
          assert.ok(p.rightFoot.z - p.leftFoot.z > 0.1 && p.rightFootPitch > 0.5)
          if (tick === 120) assert.ok(atPalm(target, p.rightHand))
        }
        if (kind !== 'Block' && tick === 102) {
          assert.ok(p.yaw - p.torsoYaw > 0.36, 'the hitting shoulder loads behind the pelvis')
          assert.ok(
            f * (p.leftHand.x - p.rightHand.x) > 0.36,
            'lead arm reaches while the striking arm cocks',
          )
        }
      }
      assert.ok(load > 0.7 && absorption > 0.7 && p.crouch < 0.2)
    }
  }
})

test('setters yield then extend from the knees, while digs use a quieter joined platform', () => {
  for (const team of [0, 1] as const) {
    const speeds: number[] = []
    for (const kind of ['Dig', 'Receive', 'Set'] as const) {
      const p = new Athlete(team, 0)
      const target = point(-4 * facing(team), 0, kind === 'Dig' ? 0.83 : kind === 'Set' ? 1.97 : 1.05)
      p.prepare(kind, target, 1, 0)
      Object.assign(p.pos, p.aim)
      let load = 0
      for (let tick = 0; tick <= 132; tick++) {
        const previous = p.rightHand
        p.move(tick * dt)
        p.pose(tick * dt, target, false)
        if (tick === 108) load = p.crouch
        if (tick === 120) {
          assert.ok(atPalm(target, p.rightHand) && atPalm(target, p.leftHand))
          assert.ok(distance(p.leftHand, p.rightHand) < (kind === 'Set' ? 0.18 : 0.13))
          speeds.push((p.rightHand.z - previous.z) / dt)
        }
      }
      if (kind === 'Set') assert.ok(load - p.crouch > 0.25)
    }
    assert.ok(speeds[0] > 0 && speeds[0] < 0.4 && speeds[1] > 0.8 && speeds[2] > 2.3)
  }
})
