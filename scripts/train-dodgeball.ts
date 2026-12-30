// node --import tsx scripts/train-dodgeball.ts [--evaluate]
import { writeFileSync } from 'node:fs'
import { format } from 'prettier'
import { Vector3 as V } from 'three'
import { Dodgeball } from '../src/arena/dodgeball/index'
import { baseline, type Policy } from '../src/arena/dodgeball/policy'
import { clamp, dt, randomSource } from '../src/arena/dodgeball/physics'
import controller from '../src/arena/dodgeball/controller.json'

const round = (n: number) => Math.round(n * 10000) / 10000
const sessions = 24
const pairs = 3
const population = 6
const fields = Object.keys(baseline) as (keyof Policy)[]
const limits: Record<keyof Policy, [number, number]> = {
  lead: [0.15, 1.15],
  depth: [1.15, 3.5],
  pressure: [-0.45, 1.25],
  catchWidth: [0.15, 0.53],
  stride: [0.68, 1.45],
  lowRate: [0.1, 0.28],
  power: [0.25, 1],
}

// Observe complete games without changing the simulated state. Positions
// here are the controller's world-space targets, before display interpolation.
class Motion {
  private feet = Array.from({ length: 12 }, () => new V())
  private hand = new V()
  private ball = new V()
  private delta = new V()
  private overhands = 0
  private speed = 0
  private fastest = 0
  private slowest = Infinity
  private plants = 0
  private stanceTicks = 0
  private slide = 0
  private launchError = 0
  private handError = 0
  private followSpeed = 0
  private followTicks = 0
  private wasReleased = false

  tick(game: Dodgeball) {
    const thrower = game.thrower
    const mode = game.mode
    const following = mode === 'live' && this.wasReleased
    this.hand.copy(thrower.rightHand)
    this.ball.copy(game.ball)
    game.step()
    this.wasReleased = mode === 'held' && game.mode === 'live'
    if (this.wasReleased) {
      const speed = game.velocity.length()
      this.handError = Math.max(
        this.handError,
        this.delta.subVectors(thrower.rightHand, this.hand).divideScalar(dt).distanceTo(game.velocity),
      )
      this.launchError = Math.max(
        this.launchError,
        this.delta.subVectors(game.ball, this.ball).divideScalar(dt).distanceTo(game.velocity),
      )
      if (
        thrower.leftFoot.z === 0 &&
        this.delta.subVectors(thrower.leftFoot, thrower.rightFoot).dot(game.velocity) > 0.3 * speed
      )
        this.plants++
      if (game.attack.style === 'Overhand') {
        this.overhands++
        this.speed += speed
        this.fastest = Math.max(this.fastest, speed)
        this.slowest = Math.min(this.slowest, speed)
      }
    }
    if (following) {
      this.followTicks++
      this.followSpeed +=
        this.delta
          .subVectors(thrower.rightHand, this.hand)
          .divideScalar(dt)
          .dot(thrower.releaseVelocity) / thrower.releaseVelocity.length()
    }
    for (const p of game.players) {
      if (p.out) continue
      for (let i = 0; i < 2; i++) {
        const foot = i ? p.leftFoot : p.rightFoot
        const before = this.feet[p.id * 2 + i]
        if (mode !== 'break' && game.clock > dt && foot.z === 0 && before.z === 0) {
          this.stanceTicks++
          this.slide = Math.max(this.slide, foot.distanceTo(before))
        }
        before.copy(foot)
      }
    }
  }

  summary() {
    return {
      overhandMeanMps: round(this.speed / this.overhands),
      overhandMinMps: round(this.slowest),
      overhandMaxMps: round(this.fastest),
      oppositeFootPlants: this.plants,
      maxHandVelocityErrorMps: round(this.handError),
      maxBallVelocityErrorMps: round(this.launchError),
      meanFirstFollowThroughMps: round(this.followSpeed / this.followTicks),
      groundedFootTicks: this.stanceTicks,
      maxGroundedFootTravelM: round(this.slide),
    }
  }
}

function play(seed: number, blue: Policy, coral: Policy, motion?: Motion) {
  const game = new Dodgeball(seed, [blue, coral])
  while (game.winner === null && game.clock < 480) {
    if (motion) motion.tick(game)
    else game.step()
  }
  if (game.winner === null) throw new Error('Incomplete match on seed ' + seed)
  return game
}

// Both sides play the same seeds. A tournament compares whole games against
// the preceding session's policy. No fit or selection uses the evaluation seeds.
function fitness(candidate: Policy, incumbent: Policy, session: number) {
  let value = 0,
    wins = 0
  for (let i = 0; i < pairs; i++) {
    const seed = 6819231 + 65003 * (session * pairs + i)
    for (const side of [0, 1]) {
      const game = side ? play(seed, incumbent, candidate) : play(seed, candidate, incumbent)
      const own = game.stats[side],
        rival = game.stats[1 - side]
      const won = game.winner === side
      wins += Number(won)
      value +=
        (won ? 1 : -1) +
        0.32 * (game.score[side] - game.score[1 - side]) +
        0.055 * (own.hits + own.catches - rival.hits - rival.catches)
    }
  }
  return { reward: round(value / (pairs * 2)), wins }
}

function train() {
  const random = randomSource(302711)
  const history = []
  let policy = { ...baseline }
  for (let session = 1; session <= sessions; session++) {
    const candidates = []
    const scale = 0.34 * (1 - session / (sessions + 5))
    for (let i = 0; i < population / 2; i++) {
      const plus = { ...policy },
        minus = { ...policy }
      for (const key of fields) {
        const [lo, hi] = limits[key]
        const sample = Math.sqrt(-2 * Math.log(1 - random())) * Math.sin(2 * Math.PI * random())
        const delta = scale * (hi - lo) * sample
        plus[key] = round(clamp(policy[key] + delta, lo, hi))
        minus[key] = round(clamp(policy[key] - delta, lo, hi))
      }
      for (const trial of [plus, minus]) {
        candidates.push({ trial, ...fitness(trial, policy, session) })
      }
    }
    candidates.sort((a, b) => b.reward - a.reward)
    // Smooth the elite mean to keep noisy single-game winners from replacing
    // the controller outright. The opponent stays frozen for the population.
    const next = { ...policy }
    for (const key of fields) {
      next[key] = round(0.32 * policy[key] + 0.34 * (candidates[0].trial[key] + candidates[1].trial[key]))
    }
    policy = next
    const { reward, wins } = candidates[0]
    history.push({ session, bestCandidateWins: wins, bestCandidateReward: reward, policy })
    console.log(
      'Session',
      session,
      'of',
      sessions,
      'best candidate',
      wins,
      '/',
      pairs * 2,
      'reward',
      reward,
    )
  }
  return { policy, history }
}

function evaluate(policy: Policy) {
  const games = 100
  const motion = new Motion()
  const wins = [0, 0]
  let shortest = Infinity,
    longest = 0,
    seconds = 0,
    rounds = 0
  const totals: Record<string, number> = {}
  const pressOnly = { ...baseline, depth: policy.depth }
  const comparison = () => ({
    seed: '31000001 + 37003 * floor(i / 2), alternating sides',
    games,
    trainedWins: 0,
    trainedRounds: 0,
    opponentRounds: 0,
  })
  const versusBaseline = comparison()
  const versusPressOnly = comparison()
  for (let i = 0; i < games; i++) {
    const game = play(8519 + 17011 * i, policy, policy, motion)
    wins[game.winner!]++
    shortest = Math.min(shortest, game.clock)
    longest = Math.max(longest, game.clock)
    seconds += game.clock
    rounds += game.score[0] + game.score[1]
    for (const team of game.stats) {
      for (const [name, count] of Object.entries(team)) totals[name] = (totals[name] ?? 0) + count
    }

    const side = i % 2
    const seed = 31000001 + Math.floor(i / 2) * 37003
    for (const [opponent, tally] of [
      [baseline, versusBaseline],
      [pressOnly, versusPressOnly],
    ] as const) {
      const paired = side ? play(seed, opponent, policy) : play(seed, policy, opponent)
      tally.trainedWins += Number(paired.winner === side)
      tally.trainedRounds += paired.score[side]
      tally.opponentRounds += paired.score[1 - side]
    }
  }
  return {
    selfPlay: {
      seed: '8519 + 17011 * i',
      games,
      wins,
      rounds,
      shortestS: round(shortest),
      longestS: round(longest),
      meanS: round(seconds / games),
      totals,
      motion: motion.summary(),
    },
    versusBaseline,
    versusPressOnly,
  }
}

if (process.argv.includes('--evaluate')) {
  console.log(JSON.stringify(evaluate(controller), null, 2))
} else {
  const { policy, history } = train()
  const evaluation = evaluate(policy)
  const report = {
    method: 'Paired evolutionary policy search in full simulated matches',
    sessions,
    population,
    gamesPerCandidate: pairs * 2,
    trainingGames: sessions * population * pairs * 2,
    baseline,
    history,
    evaluation,
  }
  const save = async (name: string, value: unknown) =>
    writeFileSync(
      new URL('../src/arena/dodgeball/' + name + '.json', import.meta.url),
      await format(JSON.stringify(value), { parser: 'json', printWidth: 106 }),
    )
  await save('controller', policy)
  await save('report', report)
  console.log(JSON.stringify(evaluation, null, 2))
}
