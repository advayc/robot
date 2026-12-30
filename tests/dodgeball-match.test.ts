import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Group, Vector3 as V } from 'three'
import { MatchAthlete } from '../src/arena/match/athlete'
import { createGame, Dodgeball } from '../src/arena/dodgeball/index'
import {
  advance,
  airDrag,
  contact,
  deflect,
  dt,
  gravity,
  limitX,
  limitY,
  mass,
  radius,
  Robot,
  robotMass,
} from '../src/arena/dodgeball/physics'
import { aim, baseline } from '../src/arena/dodgeball/policy'
import trained from '../src/arena/dodgeball/controller.json'
import report from '../src/arena/dodgeball/report.json'

test('a catch requires both palms, closing motion and a reachable incoming speed', () => {
  const p = new Robot(0)
  p.pelvis.set(0, 0, 1.05)
  p.leftHand.set(0.5, 0.095, 1.2)
  p.rightHand.set(0.5, -0.095, 1.2)
  p.defense = 'catch'
  const ball = new V(0.5, 0, 1.2)
  const velocity = new V(-15, 0, 0)
  assert.equal(contact(p, ball, velocity), 'catch')
  assert.notEqual(contact(p, ball, velocity.clone().negate()), 'catch')
  assert.notEqual(contact(p, ball, velocity.clone().multiplyScalar(1.4)), 'catch')
  p.leftHand.z += 0.4
  const hit = contact(p, ball, velocity)
  assert.ok(hit && hit !== 'catch')
  assert.equal(hit.part, 'hand')
  assert.equal(contact(p, ball.clone().setY(0.88), velocity), null)
  const chest = contact(p, new V(0.24, 0, 1.25), velocity)
  assert.ok(chest && chest !== 'catch' && chest.part === 'body')
  const before = velocity.clone().multiplyScalar(mass)
  deflect(p, velocity, chest.normal)
  const after = velocity.clone().multiplyScalar(mass).addScaledVector(p.velocity, robotMass)
  assert.ok(velocity.x > 0 && velocity.length() < 15)
  assert.ok(before.distanceTo(after) < 1e-9)
})

test('free flight follows drag and gravity, and floor or net contact ends a throw', () => {
  const ball = new V(0, 0, 1.6)
  const velocity = new V(12, 1, 1.4)
  for (let i = 0; i < 60; i++) assert.equal(advance(ball, velocity, dt), false)
  // Independent fourth-order Runge–Kutta integration at 10 µs resolution
  // of a = −k |v|v − g, with the stated mass, area and air density.
  assert.ok(ball.distanceTo(new V(5.38146538, 0.44845545, 1.08471619)) < 0.000015)
  assert.ok(velocity.distanceTo(new V(9.67493689, 0.80624474, -3.29734781)) < 0.000006)
  ball.set(0, 0, radius + 0.001)
  velocity.set(10, 0, -4)
  assert.equal(advance(ball, velocity, dt), true)
  assert.equal(ball.z, radius)
  assert.ok(velocity.z > 0 && velocity.z < 4 && velocity.x < 10)
  ball.set(0, 4.5 - radius - 0.01, 1)
  velocity.set(0, 10, 0)
  assert.equal(advance(ball, velocity, dt), true)
  assert.ok(velocity.y < 0)
})

test('releasing a perturbed throw short of the defence produces a real loose ball', () => {
  const game = new Dodgeball(147)
  while (game.mode === 'held' && game.clock < 4) game.step()
  assert.equal(game.mode, 'live')
  game.velocity.z = -24
  for (let i = 0; i < 15 && game.mode === 'live'; i++) game.step()
  assert.equal(game.mode, 'loose')
  assert.deepEqual(game.remaining, [3, 3])
  assert.equal(game.stats[game.thrower.team].misses, 1)
  for (let i = 0; i < 1200 && game.mode === 'loose'; i++) game.step()
  assert.equal(game.mode, 'held')
  assert.equal(game.stats[game.thrower.team].recoveries, 1)
  assert.ok(game.thrower.leftHand.distanceTo(game.ball) < 0.135)
  assert.ok(game.thrower.rightHand.distanceTo(game.ball) < 0.135)
  assert.deepEqual(game.score, [0, 0])
})

test('drag-aware aim lands low, flat and high throws without steering after release', () => {
  for (const distance of [4, 7, 10]) {
    for (const height of [0.25, 1.3, 1.73]) {
      const target = new Robot(3)
      target.pos.set(distance / 2, 0.9, 0)
      const ball = new V(-distance / 2, 0, 1.82)
      const velocity = new V()
      aim(
        { target, speed: 22, height, style: 'Overhand', fake: false, windup: 0.6, offset: 0 },
        baseline,
        ball,
        velocity,
        0.1,
      )
      assert.ok(Math.abs(velocity.length() - 22) < 1e-8)
      const previous = new V()
      for (let i = 0; i < 500 && ball.x < target.pos.x; i++) {
        previous.copy(ball)
        assert.equal(advance(ball, velocity, dt / 4), false)
      }
      assert.ok(ball.x >= target.pos.x)
      const at = previous.lerp(ball, (target.pos.x - previous.x) / (ball.x - previous.x))
      assert.ok(at.distanceTo(target.pos.clone().setZ(height)) < 0.003)
      assert.ok(velocity.length() < 20)
    }
  }
})

test('first to three in complete 3v3 matches, with strikes, evasions, catches and live recoveries', () => {
  const seen = new Set<string>()
  let caught = 0,
    hit = 0,
    recovered = 0,
    jumped = 0,
    ducked = 0,
    cut = 0,
    crossed = 0
  const old = new V(),
    velocity = new V(),
    shoulder = new V()
  for (const seed of [1, 9, 143, 8519, 25530, 42541]) {
    const game = new Dodgeball(seed)
    const active = game.players.map((p) => p.active)
    const lastHands = game.players.map((p) => p.rightHand.clone())
    assert.deepEqual(game.remaining, [3, 3])
    const openers = [game.thrower.team]
    let rounds = 0
    let cocked = false
    while (game.winner === null && game.clock < 300) {
      const prev = game.mode,
        holder = game.thrower
      old.copy(game.ball)
      velocity.copy(game.velocity)
      game.step()
      const next = game.mode
      if (prev !== 'break') assert.ok(game.ball.distanceTo(old) < 25 * dt, 'ball skipped a contact')
      assert.ok(game.ball.z >= radius - 1e-10)
      if (prev === 'live' && next === 'live') {
        const mean = velocity.clone().lerp(game.velocity, 0.5)
        const dv = mean.clone().multiplyScalar(-airDrag * mean.length() * dt)
        dv.z -= gravity * dt
        assert.ok(game.velocity.clone().sub(velocity).distanceTo(dv) < 0.00001)
        assert.ok(
          game.velocity.lengthSq() + 2 * gravity * game.ball.z <
            velocity.lengthSq() + 2 * gravity * old.z,
        )
        if (game.ball.x * old.x < 0) crossed++
      }
      if (prev === 'held' && next === 'live') {
        assert.ok(cocked, 'throwing arm should wind behind the shoulder')
        assert.ok(holder.rightHand.distanceTo(game.ball) < 0.105)
        assert.ok(holder.rightHand.distanceTo(holder.shoulder(shoulder, -1)) < 0.685)
        assert.ok(game.velocity.x * holder.sign > 0)
        assert.ok(game.velocity.length() > 16.8 && game.velocity.length() < 24.31)
        assert.ok(Math.abs(game.velocity.length() - game.attack.speed) < 1e-7)
        const lastHand = lastHands[holder.id]
        const gripVelocity = holder.rightHand.clone().sub(lastHand).divideScalar(dt)
        const ballVelocity = game.ball.clone().sub(old).divideScalar(dt)
        assert.ok(gripVelocity.distanceTo(game.velocity) < 1e-8)
        assert.ok(ballVelocity.distanceTo(game.velocity) < 1e-8)
        assert.equal(holder.leftFoot.z, 0)
        const stance = holder.leftFoot.clone().sub(holder.rightFoot)
        assert.ok(stance.dot(game.velocity.clone().normalize()) > 0.3)
        seen.add(game.attack.style)
        cocked = false
      }
      if (next === 'held') {
        const p = game.thrower
        assert.ok(p.active && game.attack.target.active && p.team !== game.attack.target.team)
        const dx = p.rightHand.x - p.pos.x,
          dy = p.rightHand.y - p.pos.y
        if (dx * Math.cos(p.heading) + dy * Math.sin(p.heading) < -0.18) cocked = true
        assert.ok(p.rightHand.distanceTo(game.ball) < 0.161)
        if (prev === 'live') {
          caught++
          assert.equal(holder.active, false)
          assert.ok(p.leftHand.distanceTo(game.ball) <= radius + 0.071)
        } else if (prev === 'loose') {
          recovered++
          assert.ok(p.scoop >= 0.9 && p.leftHand.distanceTo(game.ball) < 0.135)
        } else if (prev === 'break') {
          assert.deepEqual(game.remaining, [3, 3])
          assert.notEqual(openers.at(-1), p.team)
          openers.push(p.team)
        }
      }
      if (next === 'break' && prev !== 'break') {
        rounds++
        assert.equal(game.score[0] + game.score[1], rounds)
        assert.ok(game.remaining.includes(0))
      }
      for (const p of game.players) {
        if (active[p.id] && !p.active) {
          assert.equal(prev, 'live')
          if (p !== holder) {
            assert.ok(contact(p, game.ball, velocity), 'elimination without contact')
            hit++
          }
        }
        active[p.id] = p.active
        if (prev !== 'break') {
          const limit = p === holder && (prev === 'held' || p.follow > 0.5) ? 24.4 : 10.5
          assert.ok(lastHands[p.id].distanceTo(p.rightHand) < limit * dt)
        }
        lastHands[p.id].copy(p.rightHand)
        if (!p.active) continue
        assert.ok(-p.sign * p.pos.x >= 0.55 && Math.abs(p.pos.x) <= limitX)
        assert.ok(Math.abs(p.pos.y) <= limitY && p.pos.z >= 0 && p.pos.z < 0.52)
        if (p.pos.z > 0.32) jumped++
        if (p.defense === 'duck' && p.crouch > 0.84) ducked++
        if (p.defense === 'slip' && Math.abs(p.velocity.y) > 2) cut++
        for (const q of game.players) {
          if (q.id > p.id && q.active) assert.ok(q.pos.distanceTo(p.pos) > 0.76)
        }
      }
    }
    assert.ok(game.winner !== null && rounds >= 3 && rounds <= 5)
    assert.equal(game.score[game.winner], 3)
    assert.ok(game.score[1 - game.winner] < 3)
    const time = game.clock
    game.step()
    assert.equal(game.clock, time)
    for (const [i, own] of game.stats.entries()) {
      assert.equal(own.throws, own.misses + own.hits + game.stats[1 - i].catches)
    }
  }
  assert.deepEqual([...seen].sort(), ['Overhand', 'Sidearm', 'Skimmer'])
  assert.ok(caught && hit && recovered && jumped && ducked && cut && crossed)
})

test('seeded public games agree tick for tick through the opening exchanges', () => {
  const a = createGame(283)
  const b = createGame(283)
  assert.equal(a.players.length, 6)
  for (let i = 0; i < 1800; i++) {
    a.step()
    b.step()
    assert.deepEqual(a.ball, b.ball)
    assert.equal(a.detail, b.detail)
    assert.deepEqual(a.score, b.score)
  }
  assert.deepEqual(a.players, b.players)
})

test('retrieval, takeoff and elimination preserve motion through changes of state', () => {
  let exits = 0,
    jumps = 0,
    reaches = 0,
    roundEnds = 0
  const delta = new V()
  for (const seed of [1, 9, 143, 8519, 25530, 42541]) {
    const game = new Dodgeball(seed)
    const before = game.players.map((p) => ({
      active: p.active,
      parked: p.parked,
      signalled: false,
      height: p.pos.z,
      feet: [p.rightFoot.z, p.leftFoot.z],
      hands: [p.rightHand.clone(), p.leftHand.clone()],
      travel: [new V(), new V()],
    }))
    while (game.winner === null && game.clock < 300) {
      const mode = game.mode
      game.step()
      for (const p of game.players) {
        const last = before[p.id]
        if (last.active && !p.active) {
          last.signalled = false
          if (game.mode === 'break') roundEnds++
        }
        assert.equal(p.out, false, 'players must remain visible through the walk-off')
        if (!p.active) {
          if (p.leftHand.z > p.pelvis.z + 0.85) last.signalled = true
          for (const q of game.players)
            if (q.team === p.team && q !== p)
              assert.ok(q.pos.distanceTo(p.pos) >= 0.8, 'exiting player overlapped a teammate')
        }
        if (!last.parked && p.parked) {
          assert.equal(p.velocity.length(), 0)
          assert.deepEqual(last.feet, [0, 0])
          assert.ok(last.signalled, 'exit signalled overhead')
          assert.ok(Math.abs(p.pos.y) > game.court.width / 2 + 1)
          exits++
        }
        for (const i of [0, 1]) {
          const hand = i ? p.leftHand : p.rightHand
          const foot = i ? p.leftFoot : p.rightFoot
          if (!last.height && p.pos.z > 0) {
            assert.ok(foot.z >= last.feet[i], 'a swinging shoe dropped on takeoff')
            jumps++
          }
          delta.subVectors(hand, last.hands[i])
          if (p.active && p.scoop > 0 && game.mode === 'loose' && mode !== 'break') {
            assert.ok(delta.distanceTo(last.travel[i]) / dt < 8, 'abrupt reversal during a reach')
            reaches++
          }
          last.hands[i].copy(hand)
          last.travel[i].copy(delta)
          last.feet[i] = foot.z
        }
        last.height = p.pos.z
        last.active = p.active
        last.parked = p.parked
      }
    }
    assert.notEqual(game.winner, null)
  }
  assert.ok(exits > 50 && jumps > 10 && reaches > 10000 && roundEnds > 15)
})

test('a catch gives with the incoming ball and players finish the winning exchange', () => {
  let catches = 0
  for (const seed of [1, 9, 143, 8519, 25530, 42541]) {
    const game = new Dodgeball(seed)
    let decided = 0
    while (game.winner === null && game.clock < 300) {
      const before = game.mode
      game.step()
      if (before === 'live' && game.mode === 'held') {
        const p = game.thrower
        const direction = p.catchVelocity.clone().normalize()
        const hands = [p.leftHand, p.rightHand]
        const contact = hands.map((h) => h.clone().sub(p.pos))
        for (let i = 0; i < 9; i++) game.step()
        for (const [i, hand] of hands.entries()) {
          const give = hand.clone().sub(p.pos).sub(contact[i]).dot(direction)
          assert.ok(give > 0.04 && give < 0.18)
          assert.ok(hand.distanceTo(game.ball) < 0.17)
        }
        catches++
      }
      if (game.score.includes(3) && !decided) decided = game.clock
    }
    assert.ok(game.winner !== null && game.clock - decided >= 1.54)
    for (const p of game.players) {
      assert.equal(p.follow, 0)
      if (p.active) assert.equal(p.velocity.length(), 0)
    }
  }
  assert.ok(catches >= 10)
})

function createRigs(game: Dodgeball) {
  const manifest = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
    renderedBodies: string[]
  }
  const parts = new Map(manifest.renderedBodies.map((name) => [name, new Group().add(new Group())]))
  // Stub only the uniform texture canvas. The 30-link pose solver runs unmodified.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const context: object = new Proxy({}, { get: () => () => context })
  const canvas = { getContext: () => context }
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: () => canvas },
    })
    return game.players.map((p) => new MatchAthlete(parts, p.team, p.id + 1))
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

test('the G1 rig keeps its throwing palm at the ball and its elbow on a continuous path', () => {
  const game = new Dodgeball(9)
  const rigs = createRigs(game)
  const elbow = new V()
  let winding = false,
    throws = 0,
    overhand = false
  while (game.clock < 120 && game.winner === null) {
    const prev = game.mode
    game.step()
    if (prev !== 'held' || game.mode === 'break') {
      winding = false
      continue
    }
    const p = game.thrower
    const rig = rigs[p.id]
    rig.pose(p, game.clock)
    const joint = rig.links.get('right_elbow_link')!.position
    if (winding) assert.ok(joint.distanceTo(elbow) < 0.19, 'right elbow flipped at ' + game.clock)
    elbow.copy(joint)
    winding = true
    const palm = rig.palm('right')
    assert.ok(palm.distanceTo(p.rightHand) < 0.012)
    assert.ok(palm.distanceTo(game.ball) < 0.166)
    if (game.mode === 'live') {
      assert.ok(palm.distanceTo(game.ball) < 0.11)
      throws++
      if (game.attack.style === 'Overhand') overhand = true
    }
  }
  assert.ok(overhand && throws > 6)
})

test('the shipped controller matches the fitted parameters and wins on paired seeds', () => {
  assert.equal(report.history.length, 24)
  assert.equal(report.trainingGames, 864)
  const { totals, motion } = report.evaluation.selfPlay
  assert.equal(motion.oppositeFootPlants, totals.throws)
  assert.equal(motion.maxGroundedFootTravelM, 0)
  assert.equal(motion.maxHandVelocityErrorMps, 0)
  assert.equal(motion.maxBallVelocityErrorMps, 0)
  assert.ok(motion.overhandMeanMps > 20 && motion.meanFirstFollowThroughMps > 12)
  assert.ok(totals.Overhand > totals.throws / 2)
  assert.deepEqual(report.history.at(-1)?.policy, trained)
  assert.deepEqual(report.baseline, baseline)
  assert.notDeepEqual(trained, baseline)
  let wins = 0
  for (let i = 0; i < 4; i++) {
    for (const side of [0, 1]) {
      const game = new Dodgeball(31000001 + 37003 * i, side ? [baseline, trained] : [trained, baseline])
      while (game.winner === null && game.clock < 300) game.step()
      assert.notEqual(game.winner, null)
      wins += Number(game.winner === side)
    }
  }
  assert.ok(wins > 4)
})

test('sidestepping, ducking and jumping each clear a throw that would strike a stationary robot', () => {
  const saves = new Set<string>()
  for (const seed of [1, 9, 143, 8519, 25530, 42541]) {
    const game = new Dodgeball(seed)
    let frozen: Robot | undefined
    let wouldHit = false
    while (game.winner === null && game.clock < 300 && saves.size < 3) {
      const mark = game.attack.target
      const prev = game.mode
      game.step()
      if (game.mode === 'live') {
        if (!frozen && ['slip', 'jump', 'duck'].includes(mark.defense)) {
          // Carry an inert copy beside the live game. It never changes the ball.
          frozen = new Robot(mark.id)
          for (const key of [
            'pos',
            'pelvis',
            'leftHand',
            'rightHand',
            'leftFoot',
            'rightFoot',
            'rightElbow',
            'leftElbow',
          ] as const)
            frozen[key].copy(mark[key])
          for (const key of ['crouch', 'yaw', 'heading', 'torsoYaw', 'lean', 'roll'] as const)
            frozen[key] = mark[key]
          frozen.defense = mark.defense
        }
        if (frozen && contact(frozen, game.ball, game.velocity)) wouldHit = true
      } else if (prev === 'live') {
        if (frozen && wouldHit && game.phase === 'Evaded') {
          assert.ok(mark.active)
          saves.add(frozen.defense)
        }
        frozen = undefined
        wouldHit = false
      }
    }
  }
  assert.deepEqual([...saves].sort(), ['duck', 'jump', 'slip'])
})

test('all six players keep stance feet still through shuffles, changes of direction and pickups', () => {
  const game = new Dodgeball(8519)
  const rigs = createRigs(game)
  const previous = game.players.map((p) => ({
    leftAnkle: new V(),
    rightAnkle: new V(),
    yaw: p.yaw,
    torso: p.torsoYaw,
    turn: p.turnRate,
    leftFoot: p.leftFoot.clone(),
    rightFoot: p.rightFoot.clone(),
    pelvis: p.pelvis.clone(),
    leftHand: p.leftHand.clone(),
    steps: 0,
  }))
  let grounded = 0
  while (game.winner === null && game.clock < 90) {
    const prior = game.mode
    game.step()
    for (const p of game.players) {
      const old = previous[p.id]
      if (prior !== 'break' && !p.out) {
        assert.ok(Math.abs(p.yaw - old.yaw) <= 5.5 * dt)
        assert.ok(Math.abs(p.torsoYaw - old.torso) <= 11 * dt)
        assert.ok(Math.abs(p.turnRate - old.turn) <= 34.01 * dt)
        assert.ok(p.pelvis.distanceTo(old.pelvis) < 11 * dt)
        assert.ok(p.leftHand.distanceTo(old.leftHand) < 9 * dt)
        const rig = rigs[p.id]
        const checkRig = game.clock <= 15
        if (checkRig) rig.pose(p, game.clock)
        for (const side of ['left', 'right'] as const) {
          const foot = p[`${side}Foot`]
          const before = old[`${side}Foot`]
          const contact = foot.z === 0 && before.z === 0
          if (contact) {
            assert.equal(foot.distanceTo(before), 0)
            grounded++
          }
          if (checkRig) {
            const ankle = rig.links.get(side + '_ankle_roll_link')!.position
            const last = old[`${side}Ankle`]
            if (contact && last.lengthSq()) assert.ok(ankle.distanceTo(last) < 1e-5)
            last.copy(ankle)
            assert.ok(rig.palm(side).distanceTo(p[`${side}Hand`]) < 0.012)
          }
          if (before.z > 0 && foot.z === 0) old.steps++
          assert.ok(foot.distanceTo(before) < 19 * dt)
        }
      }
      old.yaw = p.yaw
      old.torso = p.torsoYaw
      old.turn = p.turnRate
      old.leftFoot.copy(p.leftFoot)
      old.rightFoot.copy(p.rightFoot)
      old.leftHand.copy(p.leftHand)
      old.pelvis.copy(p.pelvis)
    }
  }
  assert.ok(grounded > 10000)
  assert.ok(previous.every((p) => p.steps > 10))
})

test('overarm throws load the rear hip, lead with the elbow, then follow across the planted leg', () => {
  const game = new Dodgeball(9)
  let measured = 0
  const samples: { hip: number; waist: number; chest: number; lead: number; foot: V }[] = []
  const forward = new V(),
    delta = new V()
  while (game.winner === null && game.clock < 90 && measured < 4) {
    game.step()
    const p = game.thrower
    if (game.attack.style !== 'Overhand') continue
    forward.set(Math.cos(p.heading), Math.sin(p.heading), 0)
    if (game.mode === 'held') {
      samples.push({
        hip: delta.subVectors(p.pelvis, p.pos).dot(forward),
        waist: p.yaw - p.heading,
        chest: p.torsoYaw - p.heading,
        lead: delta.subVectors(p.rightElbow, p.rightHand).dot(forward),
        foot: p.leftFoot.clone(),
      })
      continue
    }
    if (!samples.length || game.mode !== 'live') continue
    assert.ok(game.ball.z > 1.78 && game.velocity.length() > 18.8)
    const loaded = samples.at(-25)!
    const opening = samples.at(-18)!
    assert.ok(loaded.hip < -0.08 && loaded.chest < -0.9)
    assert.ok(opening.waist > loaded.waist + 0.08)
    assert.ok(opening.chest < -0.94, 'chest must lag the hip turn')
    assert.ok(samples.at(-12)!.lead > 0.14)
    assert.ok(samples.slice(-12).every((frame) => frame.foot.distanceTo(p.leftFoot) < 1e-9))
    assert.ok(delta.subVectors(p.pelvis, p.pos).dot(forward) > 0.09)
    assert.ok(p.torsoYaw - p.heading > 0.24)
    const release = p.rightHand.clone()
    const planted = p.leftFoot.clone()
    game.step()
    assert.ok(delta.subVectors(p.rightHand, release).dot(forward) > 0.085)
    for (let i = 1; i < 23; i++) {
      game.step()
      assert.ok(p.leftFoot.distanceTo(planted) < 1e-9)
      if (i === 14) assert.ok(p.rightFoot.z > 0.1)
    }
    const lateral = new V(-forward.y, forward.x, 0)
    assert.ok(delta.subVectors(p.rightHand, p.pos).dot(lateral) > 0.08)
    assert.ok(p.rightHand.z < p.pelvis.z + 0.05)
    samples.length = 0
    measured++
  }
  assert.equal(measured, 4)
})

test('overarm drive keeps a bent elbow until the final extension', () => {
  for (const seed of [35, 38, 100]) {
    const game = new Dodgeball(seed)
    const p = game.thrower
    const shoulder = new V()
    const angle = () => {
      p.shoulder(shoulder, -1)
      return (shoulder.sub(p.rightElbow).angleTo(p.rightHand.clone().sub(p.rightElbow)) * 180) / Math.PI
    }
    const drive: number[] = []
    while (game.mode === 'held' && game.clock < 5) {
      game.step()
      drive.push(angle())
    }
    assert.equal(game.attack.style, 'Overhand')
    assert.notEqual(game.velocity.length(), 0)
    const release = drive.pop()!
    // A symmetric hand path used to open to 162 degrees, then fold to
    // 76 degrees, then straighten again, all in less than a tenth of a second.
    assert.ok(Math.max(...drive.slice(-12)) < 130)
    assert.ok(release > drive.at(-1)! + 10)
    game.step()
    assert.ok(angle() > release + 10)
  }
})

test('a late change of target direction cannot steer the wrist or the free ball', () => {
  const game = new Dodgeball(9)
  const p = game.thrower
  while (game.clock < 4 && p.releaseVelocity.lengthSq() === 0) game.step()
  assert.equal(game.mode, 'held')
  const expected = p.releaseVelocity.clone()
  assert.ok(expected.length() > 16)
  const target = game.attack.target
  target.pos.y += target.pos.y > 0 ? -2 : 2
  target.velocity.y *= -1
  for (let i = 0; i < 12; i++) game.step()
  assert.equal(game.mode, 'live')
  assert.ok(game.velocity.distanceTo(expected) < 1e-8)
  const next = game.ball.clone()
  for (let i = 0; i < 4; i++) advance(next, expected, dt / 4)
  game.step()
  assert.ok(game.ball.distanceTo(next) < 1e-8)
  assert.ok(game.velocity.distanceTo(expected) < 1e-8)
})

test('the assigned retriever keeps a close race regardless of player order', () => {
  for (const id of [0, 2]) {
    const game = new Dodgeball(1)
    const assigned = game.players[id],
      rival = game.players[2 - id]
    game.mode = 'loose'
    assigned.pos.set(-4, 1, 0)
    rival.pos.set(-4, -1, 0)
    game.players[1].pos.set(-7, 3, 0)
    game.velocity.set(2, 0, 0)
    game.ball.set(-4, 0.5, 0.55)
    game.step()
    assert.equal(assigned.goal.y, game.ball.y)
    game.ball.y = -0.1
    game.step()
    assert.equal(assigned.goal.y, game.ball.y)
    game.ball.y = -0.8
    game.step()
    assert.equal(rival.goal.y, game.ball.y)
  }
})
