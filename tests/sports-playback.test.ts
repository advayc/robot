import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HalfCourt, dt as courtStep } from '../src/arena/half-court/game'
import { CourtPlayback } from '../src/arena/half-court/playback'
import { Playback, type Frame } from '../src/arena/match/playback'
import { createGame } from '../src/arena/penalties'
import { dt as pointStep } from '../src/arena/table-tennis/flight'
import { Match } from '../src/arena/table-tennis/match'
import { Rally } from '../src/arena/table-tennis/rally'
import { PointPlayback } from '../src/arena/table-tennis/playback'

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('six-second replay retains every physics tick and a unique pose on every half-speed frame', () => {
  const replay = new Playback()
  const game = createGame(1)
  for (let tick = 0; tick <= 804; tick++) {
    replay.record(game)
    game.step()
  }
  assert.equal(replay.length, 721)
  const clock = game.clock
  const score = [...game.score]
  for (const hz of [60, 120, 144]) {
    for (let i = 0; i <= 12 * hz; i++) {
      const cursor = (i * 60) / hz
      const pose = replay.sample(cursor)
      // A discontinuous new attempt holds its last pose rather than
      // blending the striker through the goalkeeper.
      const expected = (84 + cursor) / 120
      assert.ok(Math.abs(pose.clock - expected) < 1 / 120 + 1e-8)
      if (hz === 60) close(pose.clock, expected)
    }
  }
  assert.equal(game.clock, clock)
  assert.deepEqual(game.score, score)
  replay.clear()
  replay.record(game)
  assert.equal(replay.length, 1)
  close(replay.sample(-1).clock, clock)
})

test('fractional poses respect planted feet, short angular paths and hard resets', () => {
  const replay = new Playback()
  const frame: Frame = {
    ball: { x: 0, y: 0, z: 1 },
    phase: 'Load',
    detail: '',
    clock: 0,
    players: [
      {
        team: 0,
        pos: { x: 0, y: 0, z: 0 },
        crouch: 0,
        yaw: Math.PI - 0.04,
        torsoYaw: -Math.PI + 0.04,
        rightElbow: { x: 0, y: 0, z: 1 },
        leftFoot: { x: 0, y: 0, z: 0 },
        rightFootPitch: 0,
      },
    ],
  }
  replay.record(frame)
  const p = frame.players[0]
  p.yaw = -Math.PI + 0.04
  p.torsoYaw = Math.PI - 0.04
  p.rightElbow!.x = 0.14
  p.rightFootPitch = 0.6
  frame.ball.x = 0.2
  frame.phase = 'Release'
  replay.record(frame)
  p.leftFoot!.x = 10
  frame.ball.x = 10
  replay.record(frame)
  const half = replay.sample(0.5)
  assert.equal(half.phase, 'Load')
  close(half.ball.x, 0.1)
  close(half.players[0].yaw, Math.PI)
  close(half.players[0].torsoYaw!, -Math.PI)
  close(half.players[0].rightFootPitch!, 0.3)
  close(half.players[0].rightElbow!.x, 0.07)
  close(half.players[0].leftFoot!.x, 0)
  close(replay.sample(1.95).ball.x, 0.2)
  close(replay.sample(2).ball.x, 10)
})

test('half-court ball, athlete and camera anchors share a render time without moving the solver', () => {
  const game = new HalfCourt(7)
  const playback = new CourtPlayback()
  for (let i = 0; i < 190; i++) game.step()
  const start = game.ball.pos.clone()
  playback.remember(game)
  game.step()
  const end = game.ball.pos.clone()
  const sample = playback.sample(game, 0.25)
  close(sample.clock, game.clock - 0.75 * courtStep)
  close(sample.ball.pos.distanceTo(start.lerp(end, 0.25)), 0)
  assert.equal(sample.handler, sample.players[game.handler.id])
  assert.equal(sample.rebounder, sample.players[game.rebounder.id])
  assert.equal(sample.shooter, sample.players[game.shooter.id])
  assert.notEqual(sample.handler.hand, game.handler.hand)
  assert.deepEqual(game.ball.pos, end)
  const restart = new HalfCourt(7)
  assert.equal(playback.sample(restart, 0.5), restart)
})

test('table tennis preserves the paddle frame and never blends into a replay of the same serve', () => {
  const { rally } = new Match('rally', 2)
  const playback = new PointPlayback()
  for (let i = 0; i < 390; i++) rally.step()
  playback.remember(rally)
  const start = rally.ball.clone()
  rally.step()
  const end = rally.ball.clone()
  const sample = playback.sample(rally, 0.5)
  close(sample.time, rally.time - pointStep / 2)
  close(sample.ball.distanceTo(start.lerp(end, 0.5)), 0)
  for (const p of sample.players) {
    close(p.axis.dot(p.normal), 0)
    close(p.normal.length(), 1)
    close(p.wrist.length(), 1)
  }
  assert.deepEqual(rally.ball, end)
  const review = new Rally(rally.feed)
  for (let i = 0; i < 391; i++) review.step()
  assert.equal(playback.sample(review, 0.5), review)
  rally.step()
  assert.equal(playback.sample(rally, 0.5), rally)
})
