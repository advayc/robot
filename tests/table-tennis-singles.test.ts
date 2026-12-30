import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 as V } from 'three'
import {
  blade,
  bounce,
  dt,
  edge,
  face,
  fly,
  half,
  hit,
  onTable,
  stroke,
  surface,
} from '../src/arena/table-tennis/flight'
import { Match } from '../src/arena/table-tennis/match'
import { Rally } from '../src/arena/table-tennis/rally'
import { Score, Umpire, type Player } from '../src/arena/table-tennis/score'

const repeat = (score: Score, p: Player, times: number) => {
  for (let i = 0; i < times; i++) score.award(p)
}

test('ITTF service rotation, unlimited deuce, lets, win by two and a frozen final score', () => {
  const s = new Score(0, 1)
  for (let i = 0; i < 20; i++) {
    assert.equal(s.server, Math.floor(i / 2) % 2)
    s.award(null)
    assert.equal(s.server, Math.floor(i / 2) % 2)
    s.award(i % 2 === 0 ? 0 : 1)
  }
  for (let i = 0; i < 40; i++) {
    assert.equal(s.server, i % 2)
    assert.equal(s.situation, i % 2 === 0 ? 'Deuce' : 'Game point')
    s.award(i % 2 === 0 ? 1 : 0)
  }
  assert.equal(s.winner, null)
  repeat(s, 1, 2)
  assert.equal(s.winner, 1)
  s.award(0)
  assert.deepEqual(s.points, [30, 32])
})

test('first server alternates between games, ends change once at five in the decider', () => {
  const s = new Score(1, 3)
  repeat(s, 0, 11)
  assert.equal(s.left, 1)
  assert.equal(s.server, 0)
  assert.deepEqual(s.points, [0, 0])
  repeat(s, 1, 11)
  assert.equal(s.left, 0)
  assert.equal(s.server, 1)
  repeat(s, 0, 4)
  assert.equal(s.left, 0)
  s.award(0)
  assert.equal(s.left, 1)
  repeat(s, 1, 5)
  assert.equal(s.left, 1)
  repeat(s, 0, 5)
  assert.equal(s.situation, 'Match point')
  s.award(0)
  assert.deepEqual(s.history, [
    [11, 0],
    [0, 11],
    [11, 5],
  ])
  assert.equal(s.winner, 0)
})

test('service must land on both sides, only a legal net service is a let', () => {
  const bad = new Umpire(0)
  bad.strike(0, false)
  assert.deepEqual(bad.result, { winner: 1, call: 'Fault' })
  for (const first of [0, 1] as const) {
    const miss = new Umpire(0)
    miss.strike(0)
    miss.net = true
    miss.bounce(first)
    miss.out()
    assert.deepEqual(miss.result, { winner: 1, call: 'Fault' })
  }
  const clip = new Umpire(1)
  clip.strike(1)
  clip.bounce(1)
  clip.net = true
  clip.bounce(0)
  clip.out()
  assert.deepEqual(clip.result, { winner: null, call: 'Let' })
})

function serve(expedite = false) {
  const ref = new Umpire(0, expedite)
  ref.strike(0)
  ref.bounce(0)
  ref.bounce(1)
  assert.ok(ref.legal)
  return ref
}

test('returns can clip the net, must bounce once and can land on any edge', () => {
  const ref = serve()
  ref.strike(1)
  ref.net = true
  ref.bounce(0)
  assert.equal(ref.result, undefined)
  ref.bounce(0)
  assert.deepEqual(ref.result, { winner: 1, call: 'Double bounce' })
  const block = serve()
  block.strike(1)
  block.strike(0)
  assert.deepEqual(block.result, { winner: 1, call: 'Obstruction' })
  const miss = serve()
  miss.strike(1)
  miss.out()
  assert.deepEqual(miss.result, { winner: 0, call: 'Out' })
  const late = serve()
  late.out()
  assert.deepEqual(late.result, { winner: 0, call: 'No return' })
  const falling = new V(0, 0, -1)
  assert.ok(onTable(new V(half, -edge, surface), falling))
  assert.ok(!onTable(new V(half, edge + 0.0001, surface), falling))
  assert.ok(!onTable(new V(0, 0, surface), falling.clone().negate()))
})

test('expedite interrupts only before 18 points and awards the receiver after 13 returns', () => {
  const s = new Score(0)
  s.award(1)
  assert.equal(s.tick(599), false)
  assert.equal(s.tick(1), true)
  assert.equal(s.server, 0)
  s.award(0)
  assert.equal(s.server, 1)
  s.award(1)
  assert.equal(s.server, 0)
  const late = new Score(0)
  repeat(late, 1, 9)
  repeat(late, 0, 9)
  assert.equal(late.tick(600), false)
  const r = serve(true)
  for (let i = 1; i <= 13; i++) {
    assert.equal(r.result, undefined)
    r.strike(1)
    r.bounce(0)
    if (i < 13) {
      r.strike(0)
      r.bounce(1)
    }
  }
  assert.deepEqual(r.result, { winner: 1, call: 'Expedite' })
})

test('paddle velocity drives the outgoing ball and stationary rubber loses energy', () => {
  const input = new V(-4.3, 0.9, 0.7)
  const aim = new V(7.9, -2.1, 1.4)
  const spin = new V()
  const { normal, velocity } = stroke(input, aim, spin, new V(0, 84, -11))
  const output = input.clone()
  hit(output, normal, velocity, spin)
  assert.ok(output.distanceTo(aim) < 1e-9)
  hit(output, normal.clone().negate(), new V(), spin)
  assert.ok(output.length() < aim.length())
})

test('upward brushing creates topspin, the flight dips, and a spinning bounce exchanges momentum', () => {
  const speed = new V(-5, 0, 0),
    spin = new V()
  hit(speed, new V(1, 0, 0), new V(2, 0, 4), spin)
  assert.ok(spin.y > 100 && speed.x > 0 && speed.z > 0)
  const flat = new V(0, 0, 1),
    top = flat.clone(),
    control = speed.clone()
  for (let i = 0; i < 96; i++) {
    fly(top, speed, spin)
    fly(flat, control)
  }
  assert.ok(flat.z - top.z > 0.02)
  for (const rate of [-100, 100, 180]) {
    const v = new V(2, 0, -2)
    const omega = new V(0, rate, 0)
    const energy = () => v.lengthSq() + (2 / 3) * 0.02 ** 2 * omega.lengthSq()
    const initial = energy()
    bounce(new V(0, 0, surface), v, omega)
    assert.ok(energy() < initial && v.z > 0)
    assert.ok(Math.abs(omega.y - rate + 75 * (v.x - 2)) < 1e-10)
    if (rate === 100) assert.equal(v.x, 2, 'rolling contact has no slip')
    else assert.equal(v.x > 2, rate > 100)
  }
})

test('drives load the trunk above planted hips and preserve subframe impact samples', () => {
  const { rally } = new Match('rally', 5)
  const turns = { Forehand: 0, Backhand: 0 }
  let offGrid = 0
  while (!rally.resolved && rally.time < 60) {
    const hits = rally.ref.hits
    rally.step()
    for (const p of rally.players) {
      const s = p.swing
      if (!s || s.label === 'Serve') continue
      const type = s.backhand ? 'Backhand' : 'Forehand'
      if (Math.abs(s.time - rally.time - 0.15) < dt) {
        turns[type] = Math.max(turns[type], Math.abs(p.torsoYaw - p.yaw))
      }
      assert.ok((p.leftFoot.y - p.rightFoot.y) * p.dir < 0.72)
      assert.ok(1.1 - 0.32 * p.crouch > 0.85)
    }
    if (hits === rally.ref.hits) continue
    if (Math.round(rally.time / dt) % 4) offGrid++
    assert.ok(new V().fromArray(rally.trace).distanceTo(rally.ball) < 1e-6)
    assert.ok(rally.spin.length() > 1)
  }
  assert.ok(rally.resolved && offGrid > 1)
  assert.ok(turns.Backhand > 0.1 && turns.Forehand > 2 * turns.Backhand)
})

test('both servers toss vertically behind the line and move to sustained physical contacts on both ends', () => {
  let contacts = 0
  for (let i = 0; i < 24; i++) {
    const left = i % 2 ? 1 : 0
    const server = (i >> 1) % 2 ? 1 : 0
    const r = new Rally({ seed: 3311 * i + 3, left, server, expedited: false })
    const first = r.players.map((p) => p.pos.clone())
    let movement = 0
    let apex = r.ball.z
    let hits = 0
    while (!r.ref.result && r.time < 90) {
      const vz = r.v.z
      if (!hits) {
        assert.equal(r.ball.x, r.origin.x)
        assert.equal(r.ball.y, r.origin.y)
        assert.ok(Math.abs(r.ball.x) > half && r.ball.z > surface)
        apex = Math.max(apex, r.ball.z)
      }
      r.step()
      for (const [j, p] of r.players.entries()) {
        movement = Math.max(movement, p.pos.distanceTo(first[j]))
        assert.ok(Math.abs(p.wrist.length() - 1) < 1e-6)
      }
      if (hits === r.ref.hits) continue
      if (!hits) {
        assert.ok(apex - r.origin.z >= 0.16)
        assert.ok(vz < 0)
      }
      const hitter = r.players[r.ref.hitter]
      const delta = r.ball.clone().sub(hitter.paddle)
      const depth = delta.dot(hitter.normal)
      assert.ok(depth <= face + 1e-7 && depth >= face - 0.04)
      assert.ok(delta.lengthSq() - depth * depth <= blade * blade)
      assert.ok(hitter.dir * r.v.x > 0)
      hits++
    }
    assert.ok(r.ref.result)
    assert.ok(movement > 0.05)
    contacts += hits
  }
  assert.ok(contacts >= 24 * 6)
})

test('complete seeded matches end legally, replay is deterministic and uses no live points', () => {
  for (const format of [1, 3, 5] as const) {
    const match = new Match(format, 907)
    for (let i = 0; i < 1800 / dt && match.winner === null; i++) match.step()
    assert.notEqual(match.winner, null)
    assert.equal(Math.max(...match.score.games), Math.ceil(format / 2))
    for (const [a, b] of match.score.history) {
      assert.ok(Math.max(a, b) >= 11)
      assert.ok(Math.abs(a - b) >= 2)
    }
    const original = JSON.stringify(match.score)
    const replay = new Rally(match.last!)
    for (let i = 0; i < 90 / dt && !replay.ref.result; i++) replay.step()
    assert.deepEqual(replay.ref.result, match.rally.ref.result)
    assert.equal(replay.time, match.rally.time)
    assert.deepEqual(replay.ball, match.rally.ball)
    match.step()
    assert.equal(JSON.stringify(match.score), original)
  }
})

test('singles shuffles keep support shoes fixed and land before forehand and backhand contacts', () => {
  let shuffles = 0
  const contacts = new Set<string>()
  for (const seed of [0, 2, 17, 23, 30, 42, 44]) {
    const { rally } = new Match('rally', seed)
    const feet = rally.players.map((p) => [p.leftFoot.clone(), p.rightFoot.clone()])
    const wrists = rally.players.map((p) => p.wrist.clone())
    let tick = 0
    while (!rally.ref.result && rally.time < 60) {
      const last = rally.ref.hits
      rally.step()
      tick++
      for (const [i, p] of rally.players.entries()) {
        const width = (p.leftFoot.y - p.rightFoot.y) * p.dir
        assert.ok(width >= 0.38 && width <= 0.87)
        assert.equal(Math.min(p.leftFoot.z, p.rightFoot.z), 0)
        for (const [side, foot] of [p.leftFoot, p.rightFoot].entries()) {
          const previous = feet[i][side]
          if (foot.z === 0 && previous.z === 0) assert.ok(foot.equals(previous))
          if (foot.z === 0 && previous.z > 0) shuffles++
          assert.ok(foot.distanceTo(previous) < 6 * dt)
          previous.copy(foot)
        }
        if (tick % 8 === 0) {
          // A sudden forehand/backhand change used to turn the wrist
          // more than 18 degrees in one 60 Hz frame.
          assert.ok(wrists[i].angleTo(p.wrist) < (15 * Math.PI) / 180)
          wrists[i].copy(p.wrist)
        }
      }
      if (last !== rally.ref.hits) {
        const p = rally.players[rally.ref.hitter]
        contacts.add(rally.label.split(' ')[0])
        assert.equal(p.leftFoot.z + p.rightFoot.z, 0)
      }
    }
  }
  assert.ok(shuffles > 40)
  assert.deepEqual(contacts, new Set(['Serve', 'Backhand', 'Forehand']))
})

test('both athletes finish their strokes during the point break without changing the call or score', () => {
  const match = new Match(1, 2)
  const { rally } = match
  while (!rally.ref.result && rally.time < 60) match.step()
  assert.ok(rally.ref.result)
  const score = JSON.stringify(match.score)
  const call = rally.ref.result
  const count = rally.ref.hits
  const end = rally.time
  const finalBall = rally.ball.clone()
  for (let tick = 0; tick < 480; tick++) match.step()
  assert.equal(match.rally, rally)
  assert.equal(rally.ref.result, call)
  assert.equal(rally.ref.hits, count)
  assert.equal(JSON.stringify(match.score), score)
  assert.ok(Math.abs(rally.time - end - 1) < 1e-9)
  assert.ok(rally.ball.distanceTo(finalBall) > 0.1)
  assert.ok(rally.ball.z >= 0.02)
  for (const p of rally.players) {
    assert.ok(p.pos.distanceTo(new V(-p.dir * 2.12, 0.08 * p.dir, 0)) < 0.1)
    assert.ok(p.crouch < 0.7)
    assert.ok(p.axis.z > 0.99)
  }
})
