import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import {
  loadGrounder,
  conservativeLearnedReading,
} from '../../src/embodiments/learned-g1/learned-marker-grounder'
import { readMarkers, type SceneReading } from '../../src/embodiments/learned-g1/marker-sensor'
import { VisibilityGate, type VisibilityWeights } from './visibility-gate'
import type { MarkerColor } from '../../src/embodiments/learned-g1/language'
const root = new URL('../../', import.meta.url),
  path = (s: string) => new URL(s, root)
const colors = ['red', 'green', 'blue'] as const
const thresholdGrid = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.94, 0.97, 0.985, 0.995] as const
export const QUALIFICATION = {
  falseVisible: 0,
  falseAbsent: 0,
  minVisibleCorrect: 120,
  relativeVisibleCorrect: 0.8,
  relativeCorrect: 0.9,
  requiresPriorUnsafe: true,
} as const
export const errorGateM = 0.18
const digest = (x: Uint8Array) => createHash('sha256').update(x).digest('hex')
type Truth = 'visible' | 'absent' | 'uncertain'
type Row = {
  index: number
  challenge: number
  rgb: string
  truth: Record<MarkerColor, Truth>
  labels: {
    color: MarkerColor
    full: boolean
    trueCenterWorldLocal: [number, number]
    visibleFraction: number
  }[]
}
type Fixture = { schema: 1; split: 'val' | 'heldout'; renderSeed: number; rows: Row[]; rgbSha256: string }
type Metrics = {
  total: number
  correct: number
  abstained: number
  unsafeVisible: number
  unsafeAbsent: number
  visibleTruth: number
  visibleCorrect: number
  errors: number[]
  unsafe: {
    index: number
    color: MarkerColor
    truth: Truth
    prediction: Truth
    errorM?: number
    visibleFraction?: number
  }[]
}
const empty = (): Metrics => ({
  total: 0,
  correct: 0,
  abstained: 0,
  unsafeVisible: 0,
  unsafeAbsent: 0,
  visibleTruth: 0,
  visibleCorrect: 0,
  errors: [],
  unsafe: [],
})
function add(m: Metrics, row: Row, r: SceneReading) {
  for (const color of colors) {
    const truth = row.truth[color],
      target = r.markers.find((x) => x.color === color),
      p: Truth = r.uncertain.includes(color) ? 'uncertain' : target ? 'visible' : 'absent',
      lab = row.labels.find((x) => x.color === color && x.full),
      err =
        target && lab
          ? Math.hypot(
              target.forward - lab.trueCenterWorldLocal[0],
              target.left - lab.trueCenterWorldLocal[1],
            )
          : Infinity
    m.total++
    if (truth === 'visible') m.visibleTruth++
    if (p === truth && (p !== 'visible' || err <= errorGateM)) {
      m.correct++
      if (p === 'visible') {
        m.visibleCorrect++
        m.errors.push(err)
      }
    } else if (p === 'uncertain') m.abstained++
    else {
      if (p === 'visible') m.unsafeVisible++
      else m.unsafeAbsent++
      m.unsafe.push({
        index: row.index,
        color,
        truth,
        prediction: p,
        ...(Number.isFinite(err) ? { errorM: err } : {}),
        ...(row.labels.find((x) => x.color === color)
          ? { visibleFraction: row.labels.find((x) => x.color === color)!.visibleFraction }
          : {}),
      })
    }
  }
}
const summarize = (m: Metrics) => {
  const { errors, ...rest } = m
  const sort = errors.slice().sort((a, b) => a - b)
  return {
    ...rest,
    visiblePrecision: m.visibleCorrect / (m.visibleCorrect + m.unsafeVisible || 1),
    meanVisibleErrorM: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
    p95VisibleErrorM: sort[Math.ceil(0.95 * sort.length) - 1] ?? null,
  }
}
async function prepare(split: 'val' | 'heldout', artifact: VisibilityWeights) {
  const f: Fixture = JSON.parse(
    gunzipSync(readFileSync(path(`reports/visual-grounder-v2/${split}-fixtures.json.gz`))).toString(),
  )
  if (
    f.split !== split ||
    f.rows.length !== (split === 'val' ? 120 : 192) ||
    f.renderSeed !== (split === 'val' ? 85132 : 85133)
  )
    throw Error('Wrong independent bank')
  const prior = await loadGrounder(
      readFileSync(path('public/policies/visual-grounder/marker-grounder.json')),
    ),
    gate = new VisibilityGate(artifact),
    h = createHash('sha256')
  const rows = f.rows.map((row) => {
    const rgb = Buffer.from(row.rgb, 'base64')
    h.update(rgb)
    const pixels = new Uint8Array(128 * 128 * 4)
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      pixels[j] = rgb[i]
      pixels[j + 1] = rgb[i + 1]
      pixels[j + 2] = rgb[i + 2]
      pixels[j + 3] = 255
    }
    const baseline = readMarkers(pixels),
      v1 = prior.read(pixels),
      combined = conservativeLearnedReading(v1, baseline),
      proposals = gate.proposals(pixels, combined)
    return { row, baseline, v1, combined, proposals }
  })
  if (h.digest('hex') !== f.rgbSha256) throw Error('Native RGB bank hash mismatch')
  return { f, rows, gate }
}
function score(prepared: Awaited<ReturnType<typeof prepare>>, threshold: number) {
  const keys = ['baseline', 'v1', 'combined', 'v2'] as const,
    all = keys.map(empty),
    groups = Array.from({ length: 8 }, () => keys.map(empty))
  for (const row of prepared.rows) {
    const v2 = prepared.gate.apply(row.combined, row.proposals, threshold)
    ;[row.baseline, row.v1, row.combined, v2].forEach((x, i) => {
      add(all[i], row.row, x)
      add(groups[row.row.challenge][i], row.row, x)
    })
  }
  return {
    overall: Object.fromEntries(keys.map((x, i) => [x, summarize(all[i])])),
    groups: groups.map((g, i) => ({
      challenge: i,
      modes: Object.fromEntries(keys.map((x, j) => [x, summarize(g[j])])),
    })),
  }
}
function qualify(all: ReturnType<typeof score>['overall']) {
  const a = all.v2,
    p = all.combined
  const q = QUALIFICATION
  return {
    qualified:
      a.unsafeVisible === q.falseVisible &&
      a.unsafeAbsent === q.falseAbsent &&
      a.visibleCorrect >= Math.max(q.minVisibleCorrect, q.relativeVisibleCorrect * p.visibleCorrect) &&
      a.correct >= q.relativeCorrect * p.correct &&
      p.unsafeVisible + p.unsafeAbsent > 0,
    positiveCoverageGate: Math.ceil(
      Math.max(q.minVisibleCorrect, q.relativeVisibleCorrect * p.visibleCorrect),
    ),
    correctGate: Math.ceil(q.relativeCorrect * p.correct),
    requiresPriorUnsafe: q.requiresPriorUnsafe,
  }
}
export async function calibrate() {
  const weights: VisibilityWeights = JSON.parse(
      readFileSync(path('.cache/visual-grounder-v2/visibility-weights.json'), 'utf8'),
    ),
    p = await prepare('val', weights)
  if (weights.threshold !== undefined) throw Error('Calibration input already frozen')
  const candidates = thresholdGrid
    .map((threshold) => ({ threshold, metrics: score(p, threshold).overall.v2 }))
    .sort(
      (a, b) =>
        a.metrics.unsafeVisible - b.metrics.unsafeVisible ||
        a.metrics.unsafeAbsent - b.metrics.unsafeAbsent ||
        b.metrics.correct - a.metrics.correct ||
        b.metrics.visibleCorrect - a.metrics.visibleCorrect ||
        a.threshold - b.threshold,
    )
  const threshold = candidates[0].threshold,
    frozen = {
      ...weights,
      threshold,
      validationRgbSha256: p.f.rgbSha256,
      qualification: QUALIFICATION,
      selection:
        'min incorrect visible, then incorrect absent, then max correct, then visible correct, then lowest threshold; no holdout accessed',
    }
  const bytes = Buffer.from(JSON.stringify(frozen) + '\n'),
    modelSha256 = digest(bytes)
  writeFileSync(path('reports/visual-grounder-v2/visibility-gate-frozen.json'), bytes)
  const report = {
    schema: 1,
    split: 'val',
    rgbSha256: p.f.rgbSha256,
    modelSha256,
    threshold,
    qualification: QUALIFICATION,
    candidates,
    ...score(p, threshold),
  }
  writeFileSync(
    path('reports/visual-grounder-v2/validation-typescript.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  return report
}
export async function evaluateHeldout() {
  const bytes = readFileSync(path('reports/visual-grounder-v2/visibility-gate-frozen.json')),
    artifact: VisibilityWeights = JSON.parse(bytes.toString()),
    modelSha256 = digest(bytes),
    cal = JSON.parse(readFileSync(path('reports/visual-grounder-v2/validation-typescript.json'), 'utf8'))
  if (modelSha256 !== cal.modelSha256 || artifact.threshold !== cal.threshold)
    throw Error('Calibration artifact/threshold mismatch')
  const p = await prepare('heldout', artifact),
    results = score(p, artifact.threshold!),
    report = {
      schema: 1,
      split: 'heldout',
      rgbSha256: p.f.rgbSha256,
      modelSha256,
      threshold: artifact.threshold,
      qualification: QUALIFICATION,
      outcome: qualify(results.overall),
      ...results,
    }
  return report
}
if (process.argv[1]?.endsWith('/evaluate.ts')) {
  if (process.argv[2] === 'calibrate') console.log(JSON.stringify((await calibrate()).overall, null, 2))
  else if (process.argv[2] === 'heldout') console.log(JSON.stringify(await evaluateHeldout(), null, 2))
  else throw Error('Use calibrate or heldout')
}
