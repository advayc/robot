import assert from 'node:assert/strict'
import test from 'node:test'
import { Quaternion, Vector3 as V } from 'three'
import { BallSpin } from '../src/arena/match/spin'
import { Playback } from '../src/arena/match/playback'
import { Shootout } from '../src/arena/penalties'
import { Volleyball } from '../src/arena/volleyball'
import { Dodgeball } from '../src/arena/dodgeball'

test('through-centre impulses add no spin, and mirrored brushes spin opposite ways', () => {
  const n = new V(1, 0, 0)
  const ball = new BallSpin(0.1)
  ball.strike(n, new V(18, 0, 0), 21, 0.4)
  assert.equal(ball.omega.length(), 0)
  ball.strike(n, new V(18, 0, 3), 21, 0.4)
  assert.ok(Math.abs(ball.omega.y - 18) < 1e-9)
  const other = new BallSpin(0.1)
  other.strike(n, new V(18, 0, -3), 21, 0.4)
  assert.ok(other.omega.clone().add(ball.omega).length() < 1e-9)
  const glancing = new BallSpin(0.1)
  glancing.strike(n, new V(1, 0, 30), 1, 0.2)
  assert.ok(Math.abs(glancing.omega.y - 3) < 1e-9)
})

test('rolling sphere has zero surface velocity at the ground and no display-rate dependence', () => {
  const v = new V(3, -4, 0)
  const ball = new BallSpin(0.1)
  ball.ground(v, 0)
  const slip = ball.omega
    .clone()
    .cross(new V(0, 0, -0.1))
    .add(v)
  assert.ok(slip.length() < 1e-10)
  for (let i = 0; i < 120; i++) ball.step(1 / 120)
  const one = new Quaternion().setFromAxisAngle(ball.omega.clone().normalize(), 50)
  assert.ok(ball.rotation.angleTo(one) < 1e-6)
  ball.ground(new V(), 0)
  assert.equal(ball.omega.length(), 0)
})

test('spin survives half-speed replay, reverse seeking, and exit to the last displayed pose', () => {
  for (const game of [new Shootout(1), new Volleyball(20), new Dodgeball(147)]) {
    const history = new Playback()
    const rotations: Quaternion[] = []
    for (let i = 0; i <= 600; i++) {
      history.record(game)
      rotations.push(game.ballRotation.clone())
      game.step()
    }
    assert.ok(rotations.some((q) => q.angleTo(rotations[0]) > 0.5))
    for (const lag of [0, 0.25, 0.73]) {
      const cursor = history.presented(lag, false)
      assert.equal(cursor, 599 + lag)
      const endpoint = history.sample(cursor)
      for (let i = 599; i >= 0; i--) {
        const frame = history.sample(i + lag)
        const q = frame.ballRotation!
        // A reset holds the previous ball for one tick instead of
        // interpolating across the entire court to the next serve.
        const t = Math.abs(frame.clock - i / 120) < 1e-8 ? 0 : lag
        const expected = rotations[i].clone().slerp(rotations[i + 1], t)
        assert.ok(q.angleTo(expected) < 1e-6)
      }
      assert.deepEqual(history.sample(cursor), endpoint)
    }
    assert.equal(history.presented(0, true), 600)
  }
})
