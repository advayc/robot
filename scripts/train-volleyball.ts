/**
 * Deterministic cross-entropy search on complete 3v3 games. One population
 * sees the same draw of match seeds. Evaluation seeds never drive selection.
 * Run from the project root with node --import tsx scripts/train-volleyball.ts
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { Volleyball, type Policy } from '../src/arena/volleyball'
import { clamp } from '../src/arena/volleyball/flight'

const baseline: Policy = {
  receiveDepth: 4.75,
  receiveWidth: 1.8,
  digDepth: 4,
  digWidth: 1.75,
  shade: 0.15,
  blockRead: 0.7,
}
const limits: Record<keyof Policy, [number, number]> = {
  receiveDepth: [3.3, 5.5],
  receiveWidth: [1.1, 2.6],
  digDepth: [3.1, 5.2],
  digWidth: [1.1, 2.55],
  shade: [-0.28, 0.34],
  blockRead: [0.44, 1.14],
}
const keys = Object.keys(baseline) as (keyof Policy)[]
const decimal = (n: number) => Number(n.toFixed(6))
const vector = (fn: (k: keyof Policy) => number) => {
  const p = { ...baseline }
  for (const k of keys) p[k] = decimal(fn(k))
  return p
}
let randomState = 41205
function uniform() {
  randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0
  return (randomState + 0.5) / 2 ** 32
}
const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())

function evaluate(policy: Policy, startSeed: number, games: number) {
  let serves = 0,
    receives = 0,
    spikes = 0,
    blocks = 0,
    digs = 0,
    sets = 0,
    net = 0,
    out = 0
  let seconds = 0,
    blueWins = 0,
    deuce = 0,
    longest = 0,
    points = 0
  for (let i = 0; i < games; ++i) {
    const game = new Volleyball(startSeed + i, policy)
    while (game.winner === null) {
      game.step()
      if (game.clock > 2400) throw Error('Unfinished game at seed ' + (startSeed + i))
    }
    const stats = game.stats
    serves += stats.Serve
    receives += stats.Receive
    spikes += stats.Spike
    sets += stats.Set
    blocks += stats.Block
    digs += stats.Dig
    net += stats.net
    out += stats.out
    longest = Math.max(longest, stats.longest)
    if (game.winner === 0) ++blueWins
    if (Math.max(...game.score) > 15) ++deuce
    points += game.score[0] + game.score[1]
    seconds += game.clock
  }
  // Credit the first pass, a dig after an attack, and a successful block.
  // Both teams use the same candidate so win percentage is not a reward.
  const reward = decimal((0.4 * receives) / serves + (0.43 * digs) / spikes + (0.17 * blocks) / spikes)
  return {
    startSeed,
    games,
    points,
    serves,
    receives,
    sets,
    spikes,
    blocks,
    digs,
    net,
    out,
    blueWins,
    deuce,
    longest,
    meanSeconds: decimal(seconds / games),
    contactsPerPoint: decimal((serves + receives + sets + spikes + blocks + digs) / points),
    receiveRate: decimal(receives / serves),
    digsPerSpike: decimal(digs / spikes),
    blocksPerSpike: decimal(blocks / spikes),
    reward,
  }
}

const validationSeed = 50000,
  validationGames = 40

// Replay the exported controller without fitting or overwriting anything.
if (process.argv.includes('--verify')) {
  const saved = JSON.parse(readFileSync('src/arena/volleyball/training.json', 'utf8'))
  const shipped = new Volleyball(0).policy
  assert.deepEqual(saved.initialPolicy, baseline)
  assert.deepEqual(saved.training.log.at(-1).mean, shipped)
  assert.deepEqual(saved.heldOut.baseline, evaluate(baseline, validationSeed, validationGames))
  assert.deepEqual(saved.heldOut.trained, evaluate(shipped, validationSeed, validationGames))
  console.log('Verified both policies on', validationGames, 'held-out matches each.')
  process.exit(0)
}

const rounds = 20,
  population = 12,
  eliteCount = 4,
  games = 4
const log = []
let mean = { ...baseline }
let sigma = vector((k) => (limits[k][1] - limits[k][0]) * 0.28)
for (let round = 1; round <= rounds; ++round) {
  const startSeed = 10000 + (round - 1) * games
  const ranked = Array.from({ length: population }, (_, i) => {
    const policy = i === 0 ? mean : vector((k) => clamp(mean[k] + normal() * sigma[k], ...limits[k]))
    return { policy, reward: evaluate(policy, startSeed, games).reward }
  }).sort((a, b) => b.reward - a.reward)
  const elite = ranked.slice(0, eliteCount)
  const average = (f: (p: Policy) => number) =>
    elite.reduce((sum, e) => sum + f(e.policy), 0) / eliteCount
  const center = vector((k) => average((p) => p[k]))
  const spread = vector((k) => Math.sqrt(average((p) => (p[k] - center[k]) ** 2)))
  mean = vector((k) => 0.25 * mean[k] + 0.75 * center[k])
  sigma = vector((k) => Math.max((limits[k][1] - limits[k][0]) * 0.035, 0.3 * sigma[k] + 0.7 * spread[k]))
  log.push({
    round,
    startSeed,
    bestReward: ranked[0].reward,
    eliteMeanReward: decimal(elite.reduce((sum, e) => sum + e.reward, 0) / eliteCount),
    mean,
  })
  console.log('Volleyball round', round, 'elite', log.at(-1)?.eliteMeanReward)
}
const report = {
  method: 'Cross-entropy search over six court positioning parameters, symmetric self-play',
  initialPolicy: baseline,
  training: {
    rounds,
    population,
    eliteCount,
    gamesPerCandidate: games,
    matches: rounds * population * games,
    log,
  },
  heldOut: {
    baseline: evaluate(baseline, validationSeed, validationGames),
    trained: evaluate(mean, validationSeed, validationGames),
  },
}
for (const [name, data] of [
  ['policy', mean],
  ['training', report],
] as const)
  writeFileSync('src/arena/volleyball/' + name + '.json', JSON.stringify(data, null, 2) + '\n')
console.log(report.heldOut)
