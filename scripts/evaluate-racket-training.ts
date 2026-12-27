// Reproduce a browser training session, then freeze the chosen settings
// and compare on the same previously unseen feeds for each stroke.
import { readFileSync, writeFileSync } from 'node:fs'
import load from '@mujoco/mujoco'
import { createRally, DRILLS } from '../src/arena/side-on-badminton/rally.js'
import {
  feedSeed,
  inBounds,
  runSession,
  type Feed,
  type Session,
  type Trial,
  type Update,
} from '../src/arena/side-on-badminton/training-loop'

const xml = readFileSync('public/arena/side-on-badminton/rally.xml', 'utf8')
const court = createRally(await load(), xml, {})
const seed = 17
const trials: Trial[] = [],
  baseline: Trial[] = [],
  trained: Trial[] = []
let settings: Session['policies'] = {}
function simulate(feed: Feed) {
  const run = court.run(feed, 1)
  let result = run.next()
  while (!result.done) result = run.next()
  return result.value
}
function measure(rows: Trial[]) {
  const valid = rows.filter((t) => inBounds(t.outcome))
  const error = valid.reduce((sum, t) => sum + t.error!, 0)
  return {
    n: rows.length,
    inBounds: valid.length,
    meanErrorCm: valid.length ? Number(((100 * error) / valid.length).toFixed(2)) : null,
  }
}
function compare(drill?: string) {
  const subset = (rows: Trial[]) => measure(rows.filter((t) => !drill || t.drill === drill))
  return { baseline: subset(baseline), trained: subset(trained) }
}
function collect(result: Update) {
  if (result.type === 'trial') trials.push(result.trial)
  else if (result.type === 'done') settings = result.policies
  else throw Error(result.message)
}
try {
  runSession({ mode: 'train', drill: 'mixed', seed, count: 0, policies: {} }, simulate, collect)
  for (const [i, drill] of DRILLS.entries()) {
    if (drill === 'rally') continue
    for (const [records, policies] of [
      [baseline, {}],
      [trained, settings],
    ] as const) {
      runSession(
        { mode: 'simulate', drill, count: 8, seed: feedSeed(seed, 2000 + i * 8), policies },
        simulate,
        (event) => {
          if (event.type === 'trial') records.push(event.trial)
        },
      )
    }
    console.log(drill, compare(drill))
  }
} finally {
  court.close()
}
const report = {
  seed,
  trials: trials.length,
  settings,
  independent: compare(),
  shots: Object.fromEntries(DRILLS.slice(1).map((d) => [d, compare(d)])),
}
console.log(report.independent)
writeFileSync(
  'reports/sports/badminton-learning/racket-calibration.json',
  JSON.stringify(report, null, 2) + '\n',
)
if (process.argv[2])
  writeFileSync(process.argv[2], JSON.stringify({ report, trials, baseline, trained }, null, 2))
