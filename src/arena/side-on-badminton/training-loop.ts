import type { Drill, Policy } from './contract'
import { DRILLS, TARGETS } from './rally.js'

type Policies = Partial<Record<Drill, Policy>>
export type Session = {
  mode: 'simulate' | 'train'
  drill: Drill | 'mixed'
  seed: number
  count: number
  policies: Policies
}
export type Feed = { drill: Drill; seed: number; policy: Policy }
type Outcome = {
  contacts: { player: number; time: number; stroke: string; exitSpeed: number }[]
  clearances: number[]
  landing: number[] | null
  winner: number | null
  reason: string
}
export type Trial = Feed & {
  phase: 'Batch' | 'Fit' | 'Baseline' | 'Candidate'
  round: number
  outcome: Outcome
  reward: number
  error: number | null
}
type Metric = { legal: number; mean: number }
export type Comparison = {
  drill: Drill
  before: Metric
  after: Metric
  accepted: boolean
}
export type Update =
  | { type: 'trial'; trial: Trial }
  | { type: 'done'; policies: Policies; validation: Comparison[] }
  | { type: 'error'; message: string }

const neutral = { yaw: 0, pitch: 0, power: 0 }
const rounds = 5
const holdout = 4

// Consecutive LCG seeds move the first lateral feed coordinate by less
// than 0.05 mm. Use an odd stride that also spreads every ninth (mixed) shot.
export const feedSeed = (seed: number, index: number) => (seed + Math.imul(index, 35179)) >>> 0

export function trialCount(s: Session) {
  if (s.mode === 'simulate') return s.count
  return (s.drill === 'mixed' ? DRILLS.length : 1) * (3 * rounds + 2 * holdout)
}

const limits = { yaw: 0.08, pitch: 0.07, power: 0.25 }
export function validPolicy(p: Policy) {
  return (
    p &&
    Object.entries(limits).every(([key, cap]) => {
      const value = p[key as keyof Policy]
      return Number.isFinite(value) && Math.abs(value) <= cap
    })
  )
}

// Search both sides of the current setting on exactly the same feed. Start
// with single-axis corrections, then refine the angle and speed together.
function perturb(p: Policy, round: number, sign: number, seed: number) {
  const factor = sign * (round < 3 ? 0.28 : 0.24 / (round - 2))
  function axis(key: keyof Policy, i: number) {
    const direction = round < 3 ? Number(i === round) : Math.sign(Math.sin(seed * (1.7 + i)))
    const bound = limits[key]
    return Math.min(bound, Math.max(-bound, p[key] + factor * direction * bound))
  }
  return { yaw: axis('yaw', 0), pitch: axis('pitch', 1), power: axis('power', 2) }
}

export function inBounds(outcome: Outcome) {
  return outcome.winner === 0 && outcome.reason === 'in' && outcome.landing !== null
}

function measure(drill: Drill, outcome: Outcome) {
  if (drill === 'rally') {
    const reward = outcome.clearances.filter((c) => c > 0).length
    return { reward, error: null }
  }
  const [x, y] = TARGETS[drill]
  const p = outcome.landing
  const error = p ? Math.hypot(p[0] - x, p[1] - y) : null
  const reward = error === null ? 0 : (Number(inBounds(outcome)) + 1 / (1 + error)) / 2
  return { reward, error }
}

export function runSession(s: Session, simulate: (feed: Feed) => Outcome, post: (event: Update) => void) {
  const policies = { ...s.policies }
  const drills = s.drill === 'mixed' ? DRILLS : [s.drill]
  const validation: Comparison[] = []
  function trial(drill: Drill, offset: number, phase: Trial['phase'], policy: Policy, round = 0) {
    const feed = { drill, seed: feedSeed(s.seed, offset), policy }
    const outcome = simulate(feed)
    const record = { ...feed, outcome, phase, round, ...measure(drill, outcome) }
    post({ type: 'trial', trial: record })
    return record
  }
  if (s.mode === 'simulate') {
    for (let i = 0; i < s.count; i++) {
      const drill = drills[i % drills.length]
      trial(drill, i, 'Batch', policies[drill] ?? neutral)
    }
  } else {
    for (const [index, drill] of drills.entries()) {
      const start = index * (rounds + holdout)
      const base = policies[drill] ?? neutral
      let best = base
      for (let i = 0; i < rounds; i++) {
        const current = trial(drill, start + i, 'Fit', best, i + 1)
        let winner = current
        for (const sign of [1, -1]) {
          const sample = trial(drill, start + i, 'Fit', perturb(best, i, sign, current.seed), i + 1)
          if (sample.reward > winner.reward) winner = sample
        }
        best = winner.policy
      }
      const baseline: Trial[] = [],
        candidate: Trial[] = []
      for (let i = 0; i < holdout; i++) {
        const offset = start + rounds + i
        baseline.push(trial(drill, offset, 'Baseline', base))
        candidate.push(trial(drill, offset, 'Candidate', best))
      }
      // Compare on-court units. More legal shots take priority over accuracy.
      const summarize = (records: Trial[]): Metric => {
        if (drill === 'rally')
          return { legal: 0, mean: records.reduce((sum, t) => sum + t.reward, 0) / records.length }
        const shots = records.filter((t) => inBounds(t.outcome))
        return {
          legal: shots.length,
          mean: shots.reduce((sum, t) => sum + t.error!, 0) / Math.max(1, shots.length),
        }
      }
      const before = summarize(baseline),
        after = summarize(candidate)
      const accepted =
        drill === 'rally'
          ? after.mean > before.mean
          : after.legal > before.legal ||
            (after.legal === before.legal && after.mean < before.mean - 0.005)
      if (accepted) policies[drill] = best
      validation.push({ drill, before, after, accepted })
    }
  }
  post({ type: 'done', policies, validation })
}
