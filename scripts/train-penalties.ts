// node --import tsx scripts/train-penalties.ts
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'
import { control, features, randomSource, type Motor } from '../src/arena/penalties/controller'
import { Ball, dt } from '../src/arena/penalties/physics'
import { kickerPose, toe, type Gait, type Swing } from '../src/arena/penalties/motion'
import { fitGait } from './fit-penalty-gait'

const sessions = 20

// Disable the frame and keeper only when measuring the underlying motor map.
// Use the same boot sweep, contact mass, drag, gravity and turf as the game.
function trial(command: Swing, gait: Gait) {
  const ball = new Ball()
  ball.strike(toe(kickerPose(0, -dt, command, gait)), toe(kickerPose(0, 0, command, gait)))
  for (let tick = 0; !ball.crossing && tick < 150; tick++) ball.advance(undefined, undefined, true)
  if (!ball.crossing) throw new Error('Failed training strike')
  return { ...ball.crossing, bounced: ball.bounced }
}

function placementError(seed: number, gait: Gait, motor?: Motor) {
  const rng = randomSource(seed)
  let squared = 0
  for (let i = 0; i < 256; i++) {
    const target = { y: (rng() - 0.5) * 6.8, z: 0.28 + 1.93 * rng(), speed: 15 + 4 * rng() }
    const result = trial(
      motor
        ? control(target, motor)
        : {
            yaw: target.y / 11,
            lift: (target.z - 0.11) / 11 + 0.1,
            speed: target.speed,
          },
      gait,
    )
    squared += (target.y - result.y) ** 2 + (target.z - result.z) ** 2
  }
  return Math.sqrt(squared / 256)
}

function train(gait: Gait) {
  const rng = randomSource(84301)
  const size = features({ y: 0, z: 0, speed: 0 }).length
  const motor: Motor = { yaw: Array(size).fill(0), lift: Array(size).fill(0) }
  // Recursive ridge regression. Each observed crossing supplies a new
  // input vector with known boot yaw and lift as its two training labels.
  const covariance = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j): number => (i === j ? 100 : 0)),
  )
  const rounds = []
  let best: (Motor & { selectedSession: number; validationRmseM: number }) | undefined
  for (let session = 1; session <= sessions; session++) {
    let fitted = 0
    for (let i = 0; i < 512; i++) {
      const command = { yaw: (rng() - 0.5) * 0.68, lift: 0.08 + rng() * 0.3, speed: 14.8 + 5.8 * rng() }
      const result = trial(command, gait)
      // Bounce creates several solutions for the same low placement.
      if (result.bounced) continue
      const target = { ...result, speed: command.speed }
      const predicted = control(target, motor)
      const x = features(target)
      const px = covariance.map((row) => row.reduce((sum, v, j) => sum + v * x[j], 0))
      const denominator = 1 + px.reduce((sum, v, j) => sum + v * x[j], 0)
      for (let j = 0; j < size; j++) {
        const gain = px[j] / denominator
        motor.yaw[j] += gain * (command.yaw - predicted.yaw)
        motor.lift[j] += gain * (command.lift - predicted.lift)
        for (let k = 0; k < size; k++) covariance[j][k] -= gain * px[k]
      }
      fitted++
    }
    const validationRmseM = placementError(39841, gait, motor)
    rounds.push({ session, fitted, validationRmseM })
    // Regression continues in place. Preserve a copy of the best weights,
    // breaking ties in favour of the earliest checkpoint.
    if (!best || validationRmseM < best.validationRmseM)
      best = { yaw: [...motor.yaw], lift: [...motor.lift], selectedSession: session, validationRmseM }
  }
  if (!best) throw new Error('No fitted checkpoint')
  return {
    checkpoint: best,
    report: {
      method: 'Recursive ridge regression of boot yaw and lift, minimum validation RMSE',
      sessions: rounds.length,
      trainingSeed: 84301,
      strikesPerSession: 512,
      fitted: rounds.reduce((sum, r) => sum + r.fitted, 0),
      targetsPerSplit: 256,
      validationSeed: 39841,
      selectedSession: best.selectedSession,
      validationRmseM: best.validationRmseM,
      testSeed: 57913,
      baselineTestRmseM: placementError(57913, gait),
      testRmseM: placementError(57913, gait, best),
      rounds,
    },
  }
}

async function save(name: string, result: unknown) {
  const filepath = fileURLToPath(new URL('../src/arena/penalties/' + name, import.meta.url))
  const options = await resolveConfig(filepath)
  writeFileSync(filepath, await format(JSON.stringify(result, null, 2), { ...options, filepath }))
}

async function evaluate(gait?: Gait) {
  const { Shootout } = await import('../src/arena/penalties/index')
  const outcomes: Record<string, number> = {}
  const games = 100,
    wins = [0, 0]
  let kicks = 0,
    early = 0,
    suddenDeath = 0,
    shortest = Infinity,
    longest = 0,
    blocks = 0,
    frame = 0
  let deflectedIn = 0,
    frameIn = 0,
    speed = 0,
    fastestS = Infinity,
    slowestS = 0
  for (let i = 0; i < games; i++) {
    const game = new Shootout(8519 + i * 17011, gait)
    while (game.winner === null && game.clock < 360) game.step()
    if (game.winner === null) throw new Error('Incomplete game ' + i)
    if (game.score[game.winner] <= game.score[1 - game.winner])
      throw new Error('Incorrect winner in game ' + i)
    wins[game.winner]++
    fastestS = Math.min(fastestS, game.clock)
    slowestS = Math.max(slowestS, game.clock)
    const count = game.history.length
    if (count < 10) early++
    if (count > 10) suddenDeath++
    shortest = Math.min(shortest, count)
    longest = Math.max(longest, count)
    kicks += count
    for (const [index, shot] of game.history.entries()) {
      if (shot.team !== index % 2 || (shot.result === 'Goal') !== !!shot.crossing?.goal)
        throw new Error('Invalid attempt in game ' + i)
      outcomes[shot.result] = (outcomes[shot.result] ?? 0) + 1
      speed += shot.launchSpeed
      if (shot.blocked) blocks++
      if (shot.frame) frame++
      if (shot.blocked && shot.result === 'Goal') deflectedIn++
      if (shot.frame && shot.result === 'Goal') frameIn++
    }
  }
  return {
    seeds: '8519 + 17011 * i, i = 0 to 99',
    games,
    wins,
    early,
    regulation: games - early - suddenDeath,
    suddenDeath,
    shortest,
    longest,
    fastestS: +fastestS.toFixed(2),
    slowestS: +slowestS.toFixed(2),
    kicks,
    meanKmh: +((speed * 3.6) / kicks).toFixed(2),
    blocks,
    deflectedIn,
    frame,
    frameIn,
    outcomes,
  }
}

if (process.argv.includes('--evaluate')) {
  console.log(await evaluate())
} else {
  const motion = fitGait(sessions)
  const { checkpoint, report } = train(motion.checkpoint)
  await save('gait.json', motion.checkpoint)
  await save('motor.json', checkpoint)
  // Import the production controller only after exporting the selected weights.
  const result = { ...report, motion: motion.report, evaluation: await evaluate(motion.checkpoint) }
  await save('report.json', result)
  console.log(result)
}
