import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { readMarkers, type SceneReading } from '../../src/embodiments/learned-g1/marker-sensor'
import {
  loadGrounder,
  conservativeLearnedReading,
} from '../../src/embodiments/learned-g1/learned-marker-grounder'
import type { MarkerColor } from '../../src/embodiments/learned-g1/language'
const COLORS = ['red', 'green', 'blue'] as const
type Truth = 'visible' | 'absent' | 'uncertain'
type Row = {
  index: number
  challenge: number
  rgb: string
  truth: Record<MarkerColor, Truth>
  labels: { color: MarkerColor; full: boolean; trueCenterWorldLocal: [number, number] }[]
}
type Fixture = { split: string; rows: Row[]; rgbSha256: string; modelSha256: string }
type Result = {
  total: number
  correct: number
  abstained: number
  unsafeVisible: number
  unsafeAbsent: number
  visibleTruth: number
  visibleCorrect: number
  errors: number[]
  unsafe: { index: number; color: string; truth: Truth; p: Truth; errorM?: number }[]
}
const initial = (): Result => ({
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
function summarize(m: Result) {
  const { errors, ...rest } = m
  const sorted = errors.slice().sort((a, b) => a - b)
  return {
    ...rest,
    visiblePrecision: m.visibleCorrect / (m.visibleCorrect + m.unsafeVisible || 1),
    meanVisibleErrorM: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
    p95VisibleErrorM: sorted[Math.ceil(0.95 * sorted.length) - 1] ?? null,
  }
}
function add(target: Result, row: Row, reading: SceneReading) {
  for (const color of COLORS) {
    const t = row.truth[color],
      marker = reading.markers.find((x) => x.color === color),
      p: Truth = reading.uncertain.includes(color) ? 'uncertain' : marker ? 'visible' : 'absent'
    target.total++
    if (t === 'visible') target.visibleTruth++
    const label = row.labels.find((x) => x.color === color && x.full),
      error =
        marker && label
          ? Math.hypot(
              marker.forward - label.trueCenterWorldLocal[0],
              marker.left - label.trueCenterWorldLocal[1],
            )
          : Infinity
    if (p === t && (p !== 'visible' || error <= 0.18)) {
      target.correct++
      if (p === 'visible') {
        target.visibleCorrect++
        target.errors.push(error)
      }
    } else if (p === 'uncertain') target.abstained++
    else {
      if (p === 'visible') target.unsafeVisible++
      else target.unsafeAbsent++
      target.unsafe.push({
        index: row.index,
        color,
        truth: t,
        p,
        ...(Number.isFinite(error) ? { errorM: error } : {}),
      })
    }
  }
}
export async function evaluate(split: 'val' | 'heldout') {
  const fixture: Fixture = JSON.parse(
    gunzipSync(
      readFileSync(new URL(`../../reports/visual-grounder/${split}-fixtures.json.gz`, import.meta.url)),
    ).toString(),
  )
  const model = readFileSync(
      new URL('../../public/policies/visual-grounder/marker-grounder.json', import.meta.url),
    ),
    digest = createHash('sha256').update(model).digest('hex')
  if (digest !== fixture.modelSha256) throw Error('Frozen model mismatch')
  const grounder = await loadGrounder(model),
    rgbHash = createHash('sha256')
  const modes = ['baseline', 'learned', 'combined'] as const,
    overall = modes.map(initial),
    groups = Array.from({ length: 8 }, () => modes.map(initial))
  const readings = []
  for (const row of fixture.rows) {
    const rgb = Buffer.from(row.rgb, 'base64')
    rgbHash.update(rgb)
    const rgba = new Uint8Array(128 * 128 * 4)
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      rgba[j] = rgb[i]
      rgba[j + 1] = rgb[i + 1]
      rgba[j + 2] = rgb[i + 2]
      rgba[j + 3] = 255
    }
    const baseline = readMarkers(rgba),
      learned = grounder.read(rgba),
      combined = conservativeLearnedReading(learned, baseline)
    const outputs = [baseline, learned, combined]
    outputs.forEach((x, i) => {
      add(overall[i], row, x)
      add(groups[row.challenge][i], row, x)
    })
    readings.push({ row, baseline, learned, combined })
  }
  if (rgbHash.digest('hex') !== fixture.rgbSha256) throw Error('Exact native RGB hash mismatch')
  return {
    report: {
      split,
      images: fixture.rows.length,
      rgbSha256: fixture.rgbSha256,
      modelSha256: digest,
      errorGateM: 0.18,
      overall: Object.fromEntries(modes.map((m, i) => [m, summarize(overall[i])])),
      groups: groups.map((g, index) => ({
        challenge: index,
        modes: Object.fromEntries(modes.map((m, i) => [m, summarize(g[i])])),
      })),
    },
    readings,
  }
}
if (process.argv[1]?.endsWith('/evaluate.ts')) {
  const split = process.argv[2]
  if (split !== 'val' && split !== 'heldout') throw Error('Supply val or heldout')
  console.log(JSON.stringify((await evaluate(split)).report, null, 2))
}
