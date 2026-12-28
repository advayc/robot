import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally, DRILLS, TARGETS } from '../src/arena/side-on-badminton/rally.js'
import singles from '../src/arena/side-on-badminton/singles.json' with { type: 'json' }
import fit from '../reports/sports/badminton-learning/rally/singles-fit.json' with { type: 'json' }
import {
  runSession,
  trialCount,
  validPolicy,
  type Feed,
  type Session,
  type Trial,
  type Update,
} from '../src/arena/side-on-badminton/training-loop'

const session: Session = { mode: 'train', drill: 'drive', seed: 91, count: 18, policies: {} }

test('singles ships the selected checkpoint from paired full-point searches', () => {
  assert.equal(fit.rounds.length, 20)
  assert.equal(new Set(fit.rounds.map((r) => r.seed)).size, fit.rounds.length)
  for (const { rewards, winner } of fit.rounds) {
    assert.equal(rewards.length, 3)
    assert.equal(winner.reward, Math.max(...rewards))
  }
  assert.deepEqual(singles, fit.rounds[fit.selectedRound - 1].winner.params)
})

const landing = (x: number, y: number) => ({
  landing: [x, y, 0],
  contacts: [],
  clearances: [0.2],
  winner: 0,
  reason: 'in',
})

function simulate(s: Session, flight: Parameters<typeof runSession>[1]) {
  const trials: Trial[] = []
  const completed: Extract<Update, { type: 'done' }>[] = []
  runSession(s, flight, (event) => {
    if (event.type === 'trial') trials.push(event.trial)
    if (event.type === 'done') completed.push(event)
  })
  assert.equal(trials.length, trialCount(s))
  assert.equal(completed.length, 1)
  return { trials, ...completed[0] }
}

test('mixed batches cover the shot menu, applying only the matching saved angles', () => {
  const net = { yaw: 0.01, pitch: 0, power: 0.1 }
  const { trials } = simulate({ ...session, mode: 'simulate', drill: 'mixed', policies: { net } }, () =>
    landing(0.5, 3),
  )
  assert.deepEqual(
    trials.map((t) => t.drill),
    [...DRILLS, ...DRILLS],
  )
  assert.equal(new Set(trials.map((t) => t.seed)).size, trials.length)
  for (const t of trials) assert.equal(t.policy.yaw, t.drill === 'net' ? net.yaw : 0)
})

test('paired search validates on fresh feeds and rejects a fit that only improves training landings', () => {
  const [x, y] = TARGETS.drive
  for (const overfit of [false, true]) {
    const observed = new Set<number>()
    const { trials, policies, validation } = simulate(session, ({ seed, policy }) => {
      observed.add(seed)
      const desired = overfit && observed.size > 5 ? -0.024 : 0.024
      return landing(x + 10 * (desired - policy.yaw), y)
    })
    assert.ok(trials.every((t) => validPolicy(t.policy)))
    const search = trials.filter((t) => t.phase === 'Fit')
    assert.equal(search.length, 15)
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(
        search.slice(i * 3, i * 3 + 3).map((t) => t.seed),
        Array(3).fill(search[i * 3].seed),
      )
    }
    const seeds = trials.filter((t) => t.phase === 'Baseline').map((t) => t.seed)
    assert.equal(seeds.length, 4)
    assert.equal(observed.size, 9)
    assert.ok(seeds.every((seed) => !search.some((t) => t.seed === seed)))
    assert.deepEqual(
      seeds,
      trials.filter((t) => t.phase === 'Candidate').map((t) => t.seed),
    )
    assert.equal(validation[0].accepted, !overfit)
    if (overfit) assert.deepEqual(policies, {})
    else assert.ok(policies.drive && policies.drive.yaw > 0)
  }
})

test('racket yaw changes a physical drive and replay preserves contact at another sampling rate', async () => {
  const court = createRally(
    await load(),
    readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8'),
  )
  try {
    function flight(feed: Feed, hz = 1) {
      const sim = court.run(feed, hz)
      let result = sim.next()
      while (!result.done) result = sim.next()
      return result.value
    }
    const base = { ...session, mode: 'simulate' as const, count: 1 }
    const first = simulate(base, flight).trials[0]
    const adjusted = simulate(
      { ...base, policies: { drive: { yaw: 0.025, pitch: 0, power: 0 } } },
      flight,
    ).trials[0]
    const replay = flight(adjusted, 60)
    assert.ok(first.outcome.contacts.length && adjusted.outcome.contacts.length)
    assert.ok(first.outcome.landing && adjusted.outcome.landing)
    assert.ok(Math.abs(first.outcome.landing[0] - adjusted.outcome.landing[0]) > 0.03)
    assert.deepEqual(replay.landing, adjusted.outcome.landing)
    assert.deepEqual(replay.contacts, adjusted.outcome.contacts)
  } finally {
    court.close()
  }
})
