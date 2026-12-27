import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SinglesGame } from '../src/arena/side-on-badminton/match'

test('the rally winner serves from the court for their own score', () => {
  const game = new SinglesGame(21)
  assert.equal(game.situation, 'Game to 21')
  assert.deepEqual(game.service, { server: 0, serviceRight: true })
  game.award(1)
  const first = game.service
  assert.deepEqual(first, { server: 1, serviceRight: false })
  game.award(0)
  assert.deepEqual(game.service, { server: 0, serviceRight: false })
  game.award(0)
  game.award(null)
  assert.deepEqual(game.service, { server: 0, serviceRight: true })
  assert.deepEqual(game.points, [2, 1])
  assert.deepEqual(first, { server: 1, serviceRight: false }, 'a replay keeps its original service')
})

test('twenty-all requires a two-point lead and the winning score is final', () => {
  const game = new SinglesGame(21)
  for (let i = 0; i < 20; i++) game.award(0)
  assert.equal(game.situation, 'Game point · Blue')
  for (let i = 0; i < 20; i++) game.award(1)
  assert.equal(game.situation, 'Deuce')
  game.award(1)
  assert.equal(game.situation, 'Game point · Orange')
  assert.equal(game.winner, null)
  game.award(1)
  game.award(0)
  assert.equal(game.winner, 1)
  assert.deepEqual(game.points, [20, 22])
})

test('a tied game at the cap ends on the next point in both formats', () => {
  for (const [target, cap] of [
    [5, 5],
    [21, 30],
  ] as const) {
    const game = new SinglesGame(target)
    for (let i = 1; i < cap; i++) {
      game.award(1)
      game.award(0)
    }
    assert.equal(game.winner, null)
    assert.equal(game.situation, 'Deciding point')
    game.award(0)
    assert.equal(game.winner, 0)
    assert.deepEqual(game.points, [cap, cap - 1])
  }
})
