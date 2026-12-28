// Exercise the actual game loop without a renderer. None of these seeds
// participate in fitting or selecting the defensive policy.
import { writeFileSync } from 'node:fs'
import { HalfCourt, dt, plays } from '../src/arena/half-court/game'

const games = 100
const finishes = plays.map((name) => ({
  name,
  attempts: 0,
  scored: 0,
  blocked: 0,
  banked: 0,
  releaseHeightM: 0,
  releaseFromGatherS: 0,
  angleDeg: 0,
}))
const shotsByPlayer = [0, 0, 0, 0, 0, 0]
const catches = [
  { type: 'wing', count: 0, gap: 0, closed: 0 },
  { type: 'kick-out', count: 0, gap: 0, closed: 0 },
]
let jumping = 0,
  late = 0,
  shots = 0,
  challenged = 0
let completed = 0,
  fullRange = 0,
  fastest = Infinity,
  slowest = 0,
  lost = 0,
  recovered = 0,
  airborneRebounds = 0,
  secondChanceShots = 0,
  kickOutShots = 0,
  kickOutMakes = 0
for (let i = 0; i < games; i++) {
  const g = new HalfCourt(8519 + i * 17011)
  let gather = 0
  let pending:
    { shot: (typeof finishes)[number]; team: number; score: number; kickOut: boolean } | undefined
  const seen = new Set()
  while (g.phase !== 'final' && g.clock < 240) {
    const last = g.phase
    g.step()
    if (g.phase === last) continue
    if ((last === 'swing' && g.phase === 'drive') || g.phase === 'flight') {
      const guards = g.players.filter((p) => p.team !== g.team)
      const gap = (p: (typeof guards)[number]) => p.pos.distanceTo(g.shooter.pos)
      if (g.phase === 'drive') {
        const row = catches[g.passes - 1]
        const nearest = Math.min(...guards.map(gap))
        row.count++
        row.gap += nearest
        if (nearest < 1.5) row.closed++
      } else {
        shots++
        if (guards.some((p) => p.contest >= 0.75 && gap(p) < 1.5)) challenged++
        for (const p of guards) {
          if (p.jump < 0.05 || p.contest < 0.75) continue
          jumping++
          if (gap(p) > 2) late++
        }
      }
    }
    const shot = finishes[plays.indexOf(g.play)]
    if (g.phase === 'gather') gather = g.clock
    if (g.phase === 'flight') {
      seen.add(g.play)
      shotsByPlayer[g.shooter.id]++
      shot.attempts++
      pending = { shot, team: g.team, score: g.score[g.team], kickOut: g.passes === 2 }
      if (pending.kickOut) kickOutShots++
      if (g.secondChance) secondChanceShots++
      shot.releaseHeightM += g.release.z
      shot.releaseFromGatherS += g.clock - gather
      const v = g.ball.velocity
      shot.angleDeg += (Math.atan2(v.z, Math.hypot(v.x, v.y)) * 180) / Math.PI
    }
    if (g.phase === 'rebound' && last !== 'flight') lost++
    if (last === 'flight' && g.blocked) shot.blocked++
    // A late bounce can still drop through. Wait for possession to settle
    // before counting either the basket or the winner of a contested board.
    if (last === 'rebound' && pending) {
      if (g.score[pending.team] > pending.score) {
        pending.shot.scored++
        if (g.ball.boardHit) pending.shot.banked++
        if (pending.kickOut) kickOutMakes++
      } else {
        if (g.team === pending.team) recovered++
        if (g.handler.jump >= 0.07 && g.ball.pos.z > 2.3) airborneRebounds++
      }
      pending = undefined
    }
  }
  if (g.phase === 'final') completed++
  if (seen.size === plays.length) fullRange++
  fastest = Math.min(fastest, g.clock)
  slowest = Math.max(slowest, g.clock)
}

const accuracy = (a: number) => Number(a.toFixed(3))
const report = {
  seed: '8519 + 17011 * i, starting at i = 0',
  games,
  completed,
  includedAllFinishes: fullRange,
  shotsByPlayer,
  physicsHz: 1 / dt,
  shortestS: accuracy(fastest),
  longestS: accuracy(slowest),
  looseBeforeShot: lost,
  offensiveReboundsOnMiss: recovered,
  airborneReboundsAbove2_3m: airborneRebounds,
  secondChanceShots,
  kickOutShots,
  kickOutMakes,
  defense: {
    catches: catches.map(({ type, count, gap, closed }) => ({
      type,
      count,
      meanGapM: accuracy(gap / count),
      within1_5m: closed,
    })),
    shots,
    handUpWithin1_5m: challenged,
    airborneContests: jumping,
    airborneFurtherThan2m: late,
  },
  finishes: finishes.map(({ releaseHeightM, releaseFromGatherS, angleDeg, ...s }) => ({
    ...s,
    meanReleaseHeightM: accuracy(releaseHeightM / s.attempts),
    meanGatherToReleaseS: accuracy(releaseFromGatherS / s.attempts),
    meanElevationDeg: accuracy(angleDeg / s.attempts),
  })),
}
writeFileSync(process.argv[2] ?? 'training/half_court/games.json', JSON.stringify(report, null, 2) + '\n')
if (completed !== games) throw new Error('Some games did not reach a result within 240 s')
