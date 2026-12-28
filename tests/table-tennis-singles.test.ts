import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 as V } from 'three'
import {
  blade,
  dt,
  edge,
  face,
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
  const { normal, speed } = stroke(input, aim)
  const output = input.clone()
  hit(output, normal, speed)
  assert.ok(output.distanceTo(aim) < 1e-9)
  hit(output, normal, 0)
  assert.ok(output.length() < aim.length())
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
