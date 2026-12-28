// Run complete supported points on seeds independent of the contact fit.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally, DRILLS, TARGETS } from '../src/arena/side-on-badminton/rally.js'
import { PLAYER_DOF, SHUTTLE_OFFSET } from '../src/arena/side-on-badminton/footwork.js'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml')
const weights = readFileSync('src/arena/side-on-badminton/impact.json')
const settings = readFileSync('reports/sports/badminton-learning/racket-calibration.json')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const engine = await load()
const sim = createRally(engine, xml.toString())
const [output, count = '12'] = process.argv.slice(2)
const trials = Number(count)
if (!Number.isInteger(trials) || trials <= 0)
  throw Error('Expected output.json and a positive number of points per drill')
const seeds = Array.from({ length: trials }, (_, i) => (7311417 + Math.imul(i, 0x9e3779b9)) >>> 0)
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length
const round = (x) => Number(x.toFixed(4))

function shot(drill, seed) {
  const g = sim.run({ drill, seed }, 120)
  let step,
    peakRate = 0
  do {
    step = g.next()
    const velocities = sim.d.qvel
    for (let i = 0; i < SHUTTLE_OFFSET; i++)
      if (i % PLAYER_DOF >= 3) peakRate = Math.max(peakRate, Math.abs(velocities[i]))
  } while (!step.done)
  const { winner, reason, contacts, clearances, landing } = step.value
  const target = TARGETS[drill]
  const error = target && landing ? Math.hypot(landing[0] - target[0], landing[1] - target[1]) : null
  return { winner, reason, contacts, clearances, error, peakRate }
}
try {
  const summary = {}
  for (const drill of DRILLS) {
    const points = seeds.map((seed) => shot(drill, seed))
    const contacts = points.flatMap((p) => p.contacts)
    const clearances = points.flatMap((p) => p.clearances)
    const landingErrors = points.flatMap((p) => (p.error === null ? [] : [p.error]))
    const exits = contacts.filter((c) => c.exitVelocity)
    summary[drill] = {
      blue: points.filter((p) => p.winner === 0).length,
      orange: points.filter((p) => p.winner === 1).length,
      reasons: points.reduce((t, p) => {
        t[p.reason] = (t[p.reason] ?? 0) + 1
        return t
      }, {}),
      hits: contacts.length,
      hitsPerPoint: points.map((p) => p.contacts.length),
      corkFace: contacts.filter((c) => c.face && c.cork).length,
      positiveNetMargins: clearances.filter((c) => c > 0).length,
      minNetMarginMetres: round(Math.min(...clearances)),
      meanExitSpeedMps: round(mean(exits.map((c) => c.exitSpeed))),
      meanVerticalExitMps: round(mean(exits.map((c) => c.exitVelocity[2]))),
      maxJointSpeedRadPerSec: round(Math.max(...points.map((p) => p.peakRate))),
      ...(landingErrors.length ? { meanLandingErrorMetres: round(mean(landingErrors)) } : {}),
    }
    console.log(drill, summary[drill])
  }
  const report = {
    modelSHA256: sha(xml),
    policySHA256: sha(weights),
    singlesSHA256: sha(readFileSync('src/arena/side-on-badminton/singles.json')),
    serviceSHA256: sha(readFileSync('src/arena/side-on-badminton/service.js')),
    smashSHA256: sha(readFileSync('src/arena/side-on-badminton/smash.json')),
    footworkSHA256: sha(readFileSync('src/arena/side-on-badminton/gait.json')),
    calibrationSHA256: sha(settings),
    seeds,
    summary,
  }
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
} finally {
  sim.close()
}
