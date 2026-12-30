import { writeFileSync } from 'node:fs'
import { format } from 'prettier'
import { Vector3 } from 'three'
import { fly, inputs, launch, random, surface } from '../src/arena/table-tennis/flight'

const rng = random(32063)
const sample = (r: () => number) => ({
  speed: 5.1 + r() * 5.3,
  distance: 2.14 + r() * 1.31,
  height: 0.84 + r() * 0.45,
})
type Sample = ReturnType<typeof sample>
const randomTest = random(19007)
const test = Array.from({ length: 2048 }, () => sample(randomTest))
function landing({ speed, height }: Sample, vz: number) {
  const p = new Vector3(0, 0, height)
  const v = new Vector3(speed, 0, vz)
  while (p.z > surface) fly(p, v)
  return p.x - (v.x * (p.z - surface)) / v.z
}

// Online recursive least squares. Each session adds 512 independent feeds.
// Fit against the vertical speed that reaches each requested tabletop target.
const weights = Array<number>(6).fill(0)
const cov: number[][] = weights.map((_, i) => weights.map((_, j) => (i === j ? 10 : 0)))
function fit(s: Sample) {
  const { distance, speed, height } = s
  let low = -2,
    high = 6
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2
    if (landing(s, mid) < distance) low = mid
    else high = mid
  }
  const { features } = inputs(distance, speed, height)
  const error = (low + high) / 2 - launch(distance, speed, height, weights)
  const a = cov.map((row) => row.reduce((sum, x, i) => sum + x * features[i], 0))
  const den = a.reduce((sum, x, i) => sum + x * features[i], 1)
  for (let i = 0; i < weights.length; i++) {
    weights[i] += (a[i] * error) / den
    for (let j = 0; j < weights.length; j++) cov[i][j] -= (a[i] * a[j]) / den
  }
}
function evaluate() {
  const errors = test.map((s) =>
    Math.abs(landing(s, launch(s.distance, s.speed, s.height, weights)) - s.distance),
  )
  return Number((errors.reduce((a, b) => a + b) / errors.length).toFixed(6))
}
const baseline = evaluate()
const sessions = []
for (let i = 1; i <= 20; i++) {
  for (let j = 0; j < 512; j++) fit(sample(rng))
  sessions.push({ round: i, meanErrorM: evaluate() })
}
const report = {
  seed: 32063,
  feedsPerRound: 512,
  testSeed: 19007,
  heldOut: test.length,
  dragFreeErrorM: baseline,
  sessions,
}
writeFileSync(
  'src/arena/table-tennis/drive.json',
  await format(JSON.stringify(weights), { parser: 'json', printWidth: 106 }),
)
writeFileSync('reports/sports/table-tennis/drive.json', JSON.stringify(report, null, 2) + '\n')
console.log(report)
