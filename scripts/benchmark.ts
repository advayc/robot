/** Fixed-seed, end-to-end evaluation through the bundled ONNX and MuJoCo WASM runtimes. */
import { writeFile, mkdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Director } from '../src/sim/director'
import { distance, direction, wrap, type Point } from '../src/sim/physics'
import { colors, halfSpan, cubeColors, pads, type Color, type Crop } from '../src/model/types'
import { image, makeWorld, policy, roll, type Marker } from '../tests/harness'
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { detail: { type: 'boolean', default: false } },
})
const count = Number(positionals[0] ?? 24)
const seed = Number(positionals[1] ?? 731911)
if (positionals.length > 2 || !Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(seed))
  throw Error('Use npm run benchmark -- [positive count] [integer seed] [--detail]')
const allowZoom = values.detail
let state = seed
const random = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return state / 2 ** 32
}
const permutation = <T>(a: T[]) => {
  const copy = [...a]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
const model = await policy()
type Result = {
  body: string
  command: string
  ok: boolean
  error?: string
  seconds?: number
  maxTilt?: number
  missMm?: number
  yawError?: number
  liftMm?: number
  decisions?: number
  zooms?: number
}
const results: Result[] = []
const digits = (x: number) => +x.toFixed(3)
const deg = (x: number) => (x * 180) / Math.PI
for (const body of ['biped', 'quad4', 'quad6', 'spot', 'arms'] as const) {
  const kind = body === 'quad4' || body === 'quad6' ? 'quad' : body
  const w = await makeWorld(kind, body === 'quad6' ? 6 : 4)
  const r = halfSpan[kind]
  for (let i = 0; i < count; i++) {
    let command: string,
      markers: Marker[],
      target: Point,
      face = false
    let source: Color = 'blue',
      stack = false
    if (kind === 'arms') {
      const lanes = [0.145, 0, -0.145]
      const cubes = permutation(lanes).map((y) => ({
        x: -0.105 + 0.041 * (random() - 0.5),
        y: y + 0.018 * (random() - 0.5),
      }))
      w.reset(cubes)
      markers = permutation(lanes).map((y, j) => ({ x: 0.108, y, color: pads[j] }))
      source = cubeColors[i % 3]
      stack = i % 4 === 2
      const pad = markers[Math.floor(random() * 3)]
      const other = cubeColors[(i + 1) % 3]
      target = stack ? cubes[(i + 1) % 3] : pad
      command = stack
        ? 'stack ' + source + ' on ' + other
        : i % 4 === 0
          ? 'pick up ' + source + ', then put it on ' + pad.color
          : i % 4 === 1
            ? 'take the ' + source + ' cube to the ' + pad.color + ' pad'
            : 'place ' + source + ' onto ' + pad.color
    } else {
      w.reset()
      const offset = random() * 2 * Math.PI
      markers = colors.slice(0, 4).map((color, j) => {
        const a = offset + (j * Math.PI) / 2 + 0.43 * random(),
          d = (0.41 + 0.405 * random()) * r
        return { color, x: d * Math.cos(a), y: d * Math.sin(a) }
      })
      const a = markers[(i + 1) % 4],
        b = markers[(i + 2) % 4]
      const byDistance = [...markers].sort((a, b) => distance(a, w.pose) - distance(b, w.pose))
      face = i % 6 === 1
      target =
        i % 6 === 2
          ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
          : i % 6 === 3
            ? byDistance[0]
            : i % 6 === 4
              ? byDistance[3]
              : a
      command = [
        'walk over to the ' + a.color + ' disc',
        'turn to face ' + a.color,
        'stand halfway between ' + a.color + ' and ' + b.color,
        'move to the nearest marker',
        'go to the farthest marker',
        'head for the ' + a.color + ' target',
      ][i % 6]
    }
    const item: Result = { body, command, ok: false }
    try {
      // Only supply a fresh rendered view when the policy requests a crop.
      // Keep the original single-view score and seed comparable.
      const detail = (crop: Crop) => {
        item.zooms = (item.zooms ?? 0) + 1
        return image(w, markers, crop)
      }
      const run = await roll(
        w,
        new Director(w, model),
        command,
        markers,
        undefined,
        allowZoom ? detail : undefined,
      )
      item.decisions = run.decisions
      item.maxTilt = digits(deg(run.peak))
      item.seconds = digits(w.time)
      if (kind === 'arms') {
        const actual = w.body(source)
        item.missMm = digits(distance(actual, target) * 1000)
        item.liftMm = digits(run.height * 1000)
        item.ok =
          item.missMm < 22 && Math.abs(actual.z - (stack ? 0.0675 : 0.0225)) < 0.01 && run.height > 0.1
      } else if (face) {
        item.yawError = digits(deg(Math.abs(wrap(direction(w.pose, target) - w.pose.yaw))))
        item.ok = item.yawError < 6 && distance({ x: 0, y: 0 }, w.pose) < r * 0.12
      } else {
        item.missMm = digits(distance(w.pose, target) * 1000)
        item.ok = item.missMm < { biped: 28, quad: 50, spot: 175 }[kind]
      }
    } catch (e) {
      item.error = String(e)
    }
    if (!item.ok) console.log('Miss', JSON.stringify(item))
    results.push(item)
  }
  w.dispose()
  console.log(body, results.filter((item) => item.body === body && item.ok).length, '/', count)
}
await model.dispose()
await mkdir('artifacts', { recursive: true })
const report = {
  seed,
  count,
  ...(allowZoom ? { allowZoom } : {}),
  successful: results.filter((item) => item.ok).length,
  total: results.length,
  results,
}
const suffix = allowZoom ? '-detail' : ''
await writeFile('artifacts/rollouts-' + seed + suffix + '.json', JSON.stringify(report, null, 2) + '\n')
console.log('Total', report.successful, '/', report.total)

if (report.successful !== report.total) process.exitCode = 1
