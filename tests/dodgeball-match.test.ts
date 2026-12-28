import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Group, Vector3 as V } from 'three'
import { MatchAthlete } from '../src/arena/match/athlete'
import { createGame, Dodgeball } from '../src/arena/dodgeball/index'
import {
  advance,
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
import { baseline } from '../src/arena/dodgeball/policy'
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

test('free flight follows gravity and ground and net impacts kill a throw', () => {
  const ball = new V(0, 0, 1.6)
  const velocity = new V(12, 1, 1.4)
  for (let i = 0; i < 60; i++) assert.equal(advance(ball, velocity, dt), false)
  assert.ok(ball.distanceTo(new V(6, 0.5, 2.3 - gravity / 8)) < 1e-10)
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
      if (prev !== 'break') assert.ok(game.ball.distanceTo(old) < 0.165, 'ball skipped a contact')
      assert.ok(game.ball.z >= radius - 1e-10)
      if (prev === 'live' && next === 'live') {
        assert.ok(Math.abs(game.velocity.z - velocity.z + gravity * dt) < 1e-9)
        if (game.ball.x * old.x < 0) crossed++
      }
      if (prev === 'held' && next === 'live') {
        assert.ok(cocked, 'throwing arm should wind behind the shoulder')
        assert.ok(holder.rightHand.distanceTo(game.ball) < 0.105)
        assert.ok(holder.rightHand.distanceTo(holder.shoulder(shoulder, -1)) < 0.685)
        assert.ok(game.velocity.x * holder.sign > 0)
        assert.ok(game.velocity.length() > 13 && game.velocity.length() < 19)
        seen.add(game.attack.style)
        cocked = false
      }
      if (next === 'held') {
        const p = game.thrower
        assert.ok(p.active && game.attack.target.active && p.team !== game.attack.target.team)
        const dx = p.rightHand.x - p.pos.x,
          dy = p.rightHand.y - p.pos.y
        if (dx * Math.cos(p.yaw) + dy * Math.sin(p.yaw) < -0.18) cocked = true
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
        if (prev !== 'break') assert.ok(lastHands[p.id].distanceTo(p.rightHand) < 0.17)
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

test('the G1 rig keeps its throwing palm at the ball and its elbow on a continuous path', () => {
  const manifest = JSON.parse(readFileSync('public/embodiments/g1.json', 'utf8')) as {
    renderedBodies: string[]
  }
  const parts = new Map(manifest.renderedBodies.map((name) => [name, new Group().add(new Group())]))
  // Stub only the uniform texture canvas. The 30-link pose solver runs unmodified.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const context: object = new Proxy({}, { get: () => () => context })
  const canvas = { getContext: () => context }
  let rig: MatchAthlete
  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: () => canvas },
    })
    rig = new MatchAthlete(parts, 0, 1)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  }
  const game = new Dodgeball(9)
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
  assert.equal(report.history.length, 20)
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
  const game = new Dodgeball(1)
  const saves = new Set<string>()
  let frozen: Robot | undefined
  let wouldHit = false
  while (game.clock < 25 && game.winner === null) {
    const mark = game.attack.target
    const prev = game.mode
    game.step()
    if (game.mode === 'live') {
      if (!frozen && ['slip', 'jump', 'duck'].includes(mark.defense)) {
        // Carry an inert copy beside the live game. It never changes the ball.
        frozen = new Robot(mark.id)
        for (const key of ['pos', 'pelvis', 'leftHand', 'rightHand'] as const) frozen[key].copy(mark[key])
        for (const key of ['crouch', 'yaw', 'lean', 'roll'] as const) frozen[key] = mark[key]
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
  assert.deepEqual([...saves].sort(), ['duck', 'jump', 'slip'])
})
