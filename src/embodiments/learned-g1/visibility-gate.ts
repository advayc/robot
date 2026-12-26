import type { Marker, SceneReading } from './marker-sensor'
import type { Layer } from './learned-marker-grounder'
const colors = ['red', 'green', 'blue'] as const
export type VisibilityWeights = {
  schema: 1
  kind: 'learned-local-rgb-visibility-v2'
  sensorSize: 128
  pooledSize: 64
  window: 9
  halfSpanM: 2.1
  layers: Layer[]
  classes: string[]
  trainingSeed: number
  trainRenderSeed: number
  validationRenderSeed: number
  trainImages: number
  validationImages: number
  trainRgbSha256: string
  sourceV1Sha256: string
  threshold?: number
}
const check = (yes: unknown, msg: string) => {
  if (!yes) throw Error('Visibility gate: ' + msg)
}
export function validateWeights(raw: VisibilityWeights) {
  check(
    raw.schema === 1 &&
      raw.kind === 'learned-local-rgb-visibility-v2' &&
      raw.sensorSize === 128 &&
      raw.pooledSize === 64 &&
      raw.window === 9 &&
      raw.halfSpanM === 2.1,
    'camera calibration',
  )
  check(
    raw.layers.length === 3 &&
      raw.layers.every(
        (l, i) =>
          l.inputs === [246, 32, 16][i] &&
          l.outputs === [32, 16, 3][i] &&
          l.weights.length === l.inputs * l.outputs &&
          l.bias.length === l.outputs &&
          l.weights.every(Number.isFinite) &&
          l.bias.every(Number.isFinite),
      ),
    'checked layer shapes',
  )
  check(raw.classes.join() === 'not-target,partial-or-near-duplicate,complete', 'class order')
  check(
    raw.trainImages === 416 &&
      raw.validationImages === 120 &&
      raw.trainingSeed === 85140 &&
      raw.trainRenderSeed === 85131 &&
      raw.validationRenderSeed === 85132 &&
      raw.sourceV1Sha256 === 'f6ef88cf7055b8aa0da3e7ab0e47215696e438294d302f7bfc4d93316be69466',
    'frozen provenance',
  )
  if (raw.threshold !== undefined)
    check(
      Number.isFinite(raw.threshold) && raw.threshold > 0 && raw.threshold < 1,
      'calibrated threshold',
    )
  return raw
}
export class VisibilityGate {
  private w: { inputs: number; outputs: number; weights: Float32Array; bias: Float32Array }[]
  constructor(readonly artifact: VisibilityWeights) {
    validateWeights(artifact)
    this.w = artifact.layers.map((l) => ({
      ...l,
      weights: Float32Array.from(l.weights),
      bias: Float32Array.from(l.bias),
    }))
  }
  /** Only actual RGBA pixels and prior RGB-derived color/location proposal.
   * No simulator object transforms, label dimensions, depth or mask input. */
  score(rgba: Uint8Array, m: Marker) {
    check(rgba.length === 128 * 128 * 4, 'actual frame shape')
    const res = 4.2 / 64,
      cy = Math.max(0, Math.min(63, Math.round(m.forward / res + 32 - 0.5))),
      cx = Math.max(0, Math.min(63, Math.round(32 - m.left / res - 0.5)))
    const color = colors.indexOf(m.color)
    check(color >= 0, 'marker color')
    let x = new Float32Array(246),
      j = 0
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const y = cy + dy,
          xx = cx + dx
        if (y < 0 || y >= 64 || xx < 0 || xx >= 64) {
          j += 3
          continue
        }
        const a = (2 * y * 128 + 2 * xx) * 4,
          b = a + 4,
          c = a + 128 * 4,
          d = c + 4
        for (let k = 0; k < 3; k++)
          x[j++] =
            ((rgba[a + 3] >= 128 ? rgba[a + k] : 0) +
              (rgba[b + 3] >= 128 ? rgba[b + k] : 0) +
              (rgba[c + 3] >= 128 ? rgba[c + k] : 0) +
              (rgba[d + 3] >= 128 ? rgba[d + k] : 0)) /
            (4 * 255)
      }
    x[243 + color] = 1
    this.w.forEach((l, i) => {
      const y = new Float32Array(l.outputs)
      for (let o = 0; o < l.outputs; o++) {
        let v = l.bias[o]
        for (let k = 0; k < l.inputs; k++) v += l.weights[o * l.inputs + k] * x[k]
        y[o] = i === this.w.length - 1 ? v : Math.max(0, v)
      }
      x = y
    })
    const max = Math.max(...x),
      p = Array.from(x, (z) => Math.exp(z - max)),
      sum = p.reduce((a, b) => a + b, 0)
    return p[2] / sum // Learned class score, not calibrated probability.
  }
  proposals(rgba: Uint8Array, reading: SceneReading) {
    return reading.markers.map((m) => ({ marker: m, fullScore: this.score(rgba, m) }))
  }
  apply(
    reading: SceneReading,
    proposals: ReturnType<VisibilityGate['proposals']>,
    threshold = this.artifact.threshold,
  ) {
    check(
      threshold !== undefined && Number.isFinite(threshold) && threshold! > 0 && threshold! < 1,
      'frozen threshold required',
    )
    const markers: Marker[] = [],
      uncertain = [...reading.uncertain]
    // A visibility gate may only abstain. It must never create a target,
    // replace a learned position, or convert uncertainty into absence.
    for (const m of reading.markers) {
      const p = proposals.find((x) => x.marker === m)
      check(!!p, 'missing RGB-derived proposal score')
      if (p!.fullScore >= threshold!) markers.push(m)
      else if (!uncertain.includes(m.color)) uncertain.push(m.color)
    }
    return { markers, uncertain }
  }
}

/** Runtime loading requires the exact threshold-frozen research artifact.
 * Offline calibration may construct the class directly, before threshold lock. */
export const VISIBILITY_V2_SHA256 = 'dc7926a263489224be669c0cc33179e9e50e91954821526a4f32a86fd80bfa7f'
export async function loadVisibilityGate(bytes: Uint8Array) {
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('')
  check(hash === VISIBILITY_V2_SHA256, 'frozen artifact digest')
  const a = validateWeights(JSON.parse(new TextDecoder().decode(bytes)))
  check(a.threshold === 0.5, 'frozen visibility threshold')
  return new VisibilityGate(a)
}
