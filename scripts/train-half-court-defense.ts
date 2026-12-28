// Cross-entropy search in the browser's 120 Hz game loop. Each candidate
// defends the same five calls on the same feeds within a round.
import { writeFileSync } from 'node:fs'
import { HalfCourt, plays, type PlayCall } from '../src/arena/half-court/game'
import type { Coverage } from '../src/arena/half-court/defense'

const ranges: Record<keyof Coverage, [number, number]> = {
  cushion: [1.35, 1.76],
  shade: [0.28, 0.78],
  lead: [0.06, 0.18],
  trail: [0.98, 1.48],
  sprint: [4.1, 5.2],
  brake: [1.8, 3.45],
  stunt: [0.18, 0.55],
  sink: [0.28, 0.72],
  jumpGap: [1.15, 1.62],
  layupDrop: [-0.4, -0.14],
  dunkDrop: [-0.21, -0.09],
}
const keys = Object.keys(ranges) as (keyof Coverage)[]
const policy = (f: (key: keyof Coverage) => number) =>
  Object.fromEntries(keys.map((key) => [key, f(key)])) as Coverage

const calls: PlayCall[] = [...plays, 'Drive & kick']
const rounds = 20,
  population = 20,
  elites = 5,
  training = 25,
  validation = 100
const round = (v: number) => Number(v.toFixed(6))
let state = 564973
function normal() {
  const draw = () => ((state = (1664525 * state + 1013904223) >>> 0) + 1) / 4294967297
  return Math.sqrt(-2 * Math.log(draw())) * Math.sin(2 * Math.PI * draw())
}

function score(weights: Coverage, seed: number, n: number) {
  let loss = 0,
    shots = 0,
    points = 0,
    catches = 0,
    gapM = 0
  for (let i = 0; i < n; i++) {
    const g = new HalfCourt(seed + 35179 * i, weights)
    const call = calls[i % calls.length]
    g.next = call
    const defense = g.players.filter((p) => p.team !== g.team)
    let released = false
    while (g.phase !== 'rebound' && g.clock < 9) {
      const phase = g.phase
      g.step()
      if (phase === 'swing' && g.phase === 'drive') {
        const gap = Math.min(...defense.map((p) => p.pos.distanceTo(g.handler.pos)))
        gapM += gap
        catches++
        // Get within a step, without running into the receiver.
        loss += 1.2 * (gap - 1.24) ** 2
      }
      if (phase === 'gather' && g.phase === 'flight') {
        released = true
        shots++
        for (const p of defense) {
          if (p.jump === 0) continue
          const gap = p.pos.distanceTo(g.shooter.pos)
          // Don't leave the floor when too far away or still sprinting.
          loss += 0.8 * Math.max(0, gap - 1.2) + 0.3 * Math.max(0, p.velocity.length() - 2.5)
          if (g.play === 'Three-pointer' || g.play === 'Jump shot') loss += 2 * Math.max(0, 1 - gap)
        }
      }
    }
    // A turnover or a lost feed is not a free stop in a contest drill.
    if (!released || (call === 'Drive & kick' && g.passes !== 2)) loss += 4
    points += g.score[0]
  }
  return { loss: round((loss + points) / n), points, shots, meanCatchGapM: round(gapM / catches) }
}

let center = policy((k) => (ranges[k][0] + ranges[k][1]) / 2)
let sigma = policy((k) => (ranges[k][1] - ranges[k][0]) * 0.28)
const validate = (candidate: Coverage) => score(candidate, 90_000_000, validation)
const initial = validate(center)
let selected = { round: 0, policy: center, validation: initial }
const history = []
for (let r = 1; r <= rounds; r++) {
  const candidates = Array.from({ length: population }, () => {
    const proposal = policy((k) => {
      const [lo, hi] = ranges[k]
      return round(Math.max(lo, Math.min(hi, center[k] + sigma[k] * normal())))
    })
    return { proposal, ...score(proposal, 20_000_000 + r * 1_000_000, training) }
  }).sort((a, b) => a.loss - b.loss)
  const best = candidates.slice(0, elites)
  center = policy((k) => round(best.reduce((sum, c) => sum + c.proposal[k], 0) / elites))
  sigma = policy((k) => {
    const variance = best.reduce((sum, c) => sum + (c.proposal[k] - center[k]) ** 2, 0) / elites
    const floor = (ranges[k][1] - ranges[k][0]) * 0.04
    return Math.max(floor, 0.35 * sigma[k] + 0.65 * Math.sqrt(variance))
  })
  const result = validate(center)
  history.push({ round: r, bestTrainingLoss: candidates[0].loss, validation: result })
  if (result.loss < selected.validation.loss) selected = { round: r, policy: center, validation: result }
}
const report = {
  rounds,
  population,
  elites,
  trainingPerCandidate: training,
  validation,
  calls,
  initial,
  selected,
  history,
}
writeFileSync('src/arena/half-court/defense.json', JSON.stringify(selected.policy, null, 2) + '\n')
writeFileSync('training/half_court/defense-report.json', JSON.stringify(report, null, 2) + '\n')
console.log({ initial, selected })
