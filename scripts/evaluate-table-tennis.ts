import { writeFileSync } from 'node:fs'
import { dt } from '../src/arena/table-tennis/flight'
import { Match } from '../src/arena/table-tennis/match'
import drive from '../src/arena/table-tennis/drive.json'

const seeds = Array.from({ length: 32 }, (_, i) => 89577 + i * 4099)
function evaluate(weights: number[]) {
  const scores: number[][][] = []
  const calls: Record<string, number> = {}
  const counts: number[] = []
  const wins = [0, 0]
  let totalTime = 0
  let travel = 0
  let peakSpeed = 0
  let contacts = 0
  let highTosses = 0
  for (const seed of seeds) {
    const game = new Match(3, seed, weights)
    let elapsed = 0
    while (game.winner === null) {
      const point = game.rally
      const feet = point.players.map((p) => p.pos.clone())
      let apex = point.ball.z
      while (!point.ref.result) {
        if ((elapsed += dt) > 3600) throw Error('A match did not finish at seed ' + seed)
        game.step()
        if (!point.ref.hits) apex = Math.max(apex, point.ball.z)
        peakSpeed = Math.max(peakSpeed, point.speed)
        for (const [i, target] of feet.entries()) {
          const location = point.players[i].pos
          travel += target.distanceTo(location)
          target.copy(location)
        }
      }
      const { call } = point.ref.result
      calls[call] = (calls[call] ?? 0) + 1
      counts.push(point.ref.hits)
      contacts += point.ref.hits
      if (apex - point.origin.z >= 0.16) highTosses++
      while (game.rally === point && game.winner === null) {
        game.step()
        elapsed += dt
      }
    }
    totalTime += elapsed
    wins[game.winner]++
    scores.push(game.score.history)
  }
  counts.sort((a, b) => a - b)
  const rounds = counts.length
  const fixed = (value: number) => Number(value.toFixed(3))
  return {
    completed: scores.length,
    wins,
    calls,
    rallies: rounds,
    highTosses,
    contacts,
    meanHits: fixed(contacts / rounds),
    medianHits: counts[Math.floor(rounds / 2)],
    longest: counts[rounds - 1],
    atLeastTen: counts.filter((x) => x >= 10).length,
    peakExitSpeedMps: fixed(peakSpeed),
    meanTravelPerPlayerPerRallyM: fixed(travel / (2 * rounds)),
    meanMatchSeconds: fixed(totalTime / scores.length),
    scores,
  }
}

const report = { seeds, baseline: evaluate(drive.map(() => 0)), trained: evaluate(drive) }
writeFileSync('reports/sports/table-tennis/matches.json', JSON.stringify(report, null, 2) + '\n')
console.log(report.baseline, report.trained)
