// Reproduce a complete game with the same controller, scoring and feeds as the UI.
// node --import tsx scripts/validate_match.mjs report.json [5|21|pairs] [first seed]
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import load from '@mujoco/mujoco'
import { createRally } from '../src/arena/side-on-badminton/rally.js'
import { PLAYER_DOF } from '../src/arena/side-on-badminton/footwork.js'
import { soleClearance } from '../src/arena/side-on-badminton/sole.js'
import { SinglesGame } from '../src/arena/side-on-badminton/match.ts'
import { feedSeed } from '../src/arena/side-on-badminton/training-loop.ts'

const [output, goal = '21', first = '1'] = process.argv.slice(2)
if (!output || !['5', '21', 'pairs'].includes(goal))
  throw Error('Expected output.json [5|21|pairs] [seed]')
const paired = goal === 'pairs'
const engine = await load()
const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')
const sim = createRally(engine, xml)
const { d, m } = sim
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const files = [
  'gait.json',
  'impact.json',
  'singles.json',
  'smash.json',
  'defense.js',
  'smash.js',
  'strokes.js',
  'service.js',
  'footwork.js',
  'sole.js',
  'rally.js',
  'match.ts',
]
const measured = Object.fromEntries(
  files.map((name) => [name, sha(readFileSync('src/arena/side-on-badminton/' + name))]),
)
measured['rally.xml'] = sha(xml)
const game = paired ? null : new SinglesGame(+goal)
const hz = 2000
const shoeHeight = [0, 1].map((player) => soleClearance(engine, m, player))
function point(seed, index) {
  // Fixed service sides let two policies play identical openings even if
  // their point winners differ. The game mode uses the actual score.
  const serve = game?.service ?? { server: (index >> 1) % 2, serviceRight: index % 2 === 0 }
  const gen = sim.run({ drill: 'rally', seed, ...serve }, hz)
  let rate = 0,
    load = 0,
    rise = 0,
    flight = 0,
    off = 0
  const air = [0, 0],
    distance = [0, 0],
    retreat = [0, 0],
    prev = [],
    min = [Infinity, Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity)
  for (;;) {
    const { value, done } = gen.next()
    for (let player = 0; player < 2; player++) {
      const b = player * PLAYER_DOF
      const p = d.qpos.slice(b, b + 3)
      if (!p.every(Number.isFinite)) throw Error('Non-finite state on seed ' + seed)
      if (prev[player]) {
        distance[player] += Math.hypot(p[0] - prev[player][0], p[1] - prev[player][1])
        retreat[player] += Math.max(0, prev[player][1] - p[1])
      }
      for (let k = 0; k < 2; k++) {
        const j = 2 * player + k
        min[j] = Math.min(min[j], p[k])
        max[j] = Math.max(max[j], p[k])
      }
      prev[player] = p
      for (let j = 3; j < PLAYER_DOF; j++) rate = Math.max(rate, Math.abs(d.qvel[b + j]))
      load = Math.max(load, d.qfrc_constraint[b + 2])
      rise = Math.max(rise, p[2])
      if (p[2] > 0.02 && shoeHeight[player](d) > 0.003) {
        air[player] += 1 / hz
        flight = Math.max(flight, air[player])
        off = Math.max(off, Math.abs(d.ctrl[b + 2]))
      } else air[player] = 0
    }
    if (!done) continue
    const { contacts, clearances, winner, reason } = value
    const smashes = contacts.flatMap((c, i) =>
      c.airborne
        ? [
            {
              player: c.player,
              time: c.time,
              heightM: c.position[2],
              downMps: -c.exitVelocity[2],
              speedMps: c.exitSpeed,
              netMarginM: clearances[i] ?? null,
              defended: contacts[i + 1]?.stroke === 'block',
            },
          ]
        : [],
    )
    game?.award(winner)
    return {
      seed,
      ...serve,
      score: game ? [...game.points] : undefined,
      winner,
      reason,
      durationS: d.time,
      strokes: contacts.map((c) => c.stroke),
      exitMps: contacts.map((c) => c.exitSpeed),
      faceHits: contacts.filter((c) => c.face && c.cork).length,
      crossings: clearances.length,
      distanceM: distance,
      retreatM: retreat,
      // Local depth slides are zero at 1.96 m from the net in rally.xml.
      farthestM: [1.96 - min[1], 1.96 - min[3]],
      spanM: max.map((v, i) => v - min[i]),
      peakJointRadS: rate,
      peakSupportN: load,
      peakRiseM: rise,
      flightS: flight,
      flightMotorN: off,
      smashes,
    }
  }
}
const points = []
const sum = (a) => a.reduce((s, n) => s + n, 0)
const mean = (a) => (a.length ? sum(a) / a.length : null)
try {
  while (game ? game.winner === null && points.length < 80 : points.length < 32) {
    const r = point(feedSeed(+first, points.length), points.length)
    points.push(r)
    console.log(
      r.seed,
      r.score,
      r.reason,
      r.strokes.join(' '),
      Math.round(r.peakJointRadS),
      Math.round(r.peakSupportN),
      r.flightMotorN,
    )
  }
  const smashes = points.flatMap((p) => p.smashes)
  const strokes = points.flatMap((p) => p.strokes)
  const summary = {
    winner: game?.winner,
    score: game?.points,
    points: points.length,
    timeouts: points.filter((p) => p.winner === null).length,
    hits: strokes.length,
    corkFaceHits: sum(points.map((p) => p.faceHits)),
    crossings: sum(points.map((p) => p.crossings)),
    counts: Object.fromEntries(
      [...new Set(strokes)].map((k) => [k, strokes.filter((s) => s === k).length]),
    ),
    meanPlayerDistanceM: mean(points.flatMap((p) => p.distanceM)),
    meanRetreatM: mean(points.flatMap((p) => p.retreatM)),
    meanFarthestM: mean(points.flatMap((p) => p.farthestM)),
    meanMovementMps: sum(points.flatMap((p) => p.distanceM)) / (2 * sum(points.map((p) => p.durationS))),
    meanReturnMps: mean(points.flatMap((p) => p.exitMps.slice(1))),
    meanExitByStrokeMps: Object.fromEntries(
      [...new Set(strokes)].map((k) => [
        k,
        mean(points.flatMap((p) => p.exitMps.filter((_, i) => p.strokes[i] === k))),
      ]),
    ),
    airborneHits: smashes.length,
    downward: smashes.filter((s) => s.downMps > 0).length,
    blocks: smashes.filter((s) => s.defended).length,
    meanStrikeHeightM: mean(smashes.map((s) => s.heightM)),
    meanExitSpeedMps: mean(smashes.map((s) => s.speedMps)),
    peakJointRadS: Math.max(...points.map((p) => p.peakJointRadS)),
    peakSupportN: Math.max(...points.map((p) => p.peakSupportN)),
    longestFlightS: Math.max(...points.map((p) => p.flightS)),
    maxFlightMotorN: Math.max(...points.map((p) => p.flightMotorN)),
  }
  console.log(summary)
  writeFileSync(
    output,
    JSON.stringify(
      { measured, hz, goal: paired ? 'pairs' : +goal, summary, points },
      (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v),
      2,
    ) + '\n',
  )
  if (game?.winner === null) throw Error('Game did not finish')
} finally {
  sim.close()
}
