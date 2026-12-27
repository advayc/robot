// Exercise the actual game loop without a renderer. Training only sees the
// simplified rollout losses, never these complete games or their outcomes.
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
  finishes: finishes.map(({ releaseHeightM, releaseFromGatherS, angleDeg, ...s }) => ({
    ...s,
    meanReleaseHeightM: accuracy(releaseHeightM / s.attempts),
    meanGatherToReleaseS: accuracy(releaseFromGatherS / s.attempts),
    meanElevationDeg: accuracy(angleDeg / s.attempts),
  })),
}
writeFileSync('training/half_court/games.json', JSON.stringify(report, null, 2) + '\n')
if (completed !== games) throw new Error('Some games did not reach a result within 240 s')
