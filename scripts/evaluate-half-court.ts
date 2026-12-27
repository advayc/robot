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
  recovered = 0
for (let i = 0; i < games; i++) {
  const g = new HalfCourt(8519 + i * 17011)
  let gather = 0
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
      shot.releaseHeightM += g.release.z
      shot.releaseFromGatherS += g.clock - gather
      const v = g.ball.velocity
      shot.angleDeg += (Math.atan2(v.z, Math.hypot(v.x, v.y)) * 180) / Math.PI
    }
    if (g.phase === 'rebound') {
      if (last !== 'flight') lost++
      else {
        if (g.points) shot.scored++
        if (g.ball.boardHit && g.points) shot.banked++
        if (g.blocked) shot.blocked++
        if (!g.points && g.rebounder.team === g.team) recovered++
      }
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
  finishes: finishes.map(({ releaseHeightM, releaseFromGatherS, angleDeg, ...s }) => ({
    ...s,
    meanReleaseHeightM: accuracy(releaseHeightM / s.attempts),
    meanGatherToReleaseS: accuracy(releaseFromGatherS / s.attempts),
    meanElevationDeg: accuracy(angleDeg / s.attempts),
  })),
}
writeFileSync('training/half_court/games.json', JSON.stringify(report, null, 2) + '\n')
if (completed !== games) throw new Error('Some games did not reach a result within 240 s')
