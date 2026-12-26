import type { MarkerColor, Instruction } from './language'
import type { SceneReading, Marker } from './marker-sensor'

/** Lightweight learned spatial RGB marker grounder. Inputs are actual isolated
 * camera pixels only; supervised segmentation and scene coordinate labels
 * exist only in offline training/evaluation. Pure synchronous inference;
 * no actuators, language model, external calls or hardware. */
const COLORS: MarkerColor[] = ['red', 'green', 'blue']
export type Layer = { inputs: number; outputs: number; weights: number[]; bias: number[] }
export type GrounderArtifact = {
  schema: 1
  kind: 'learned-planar-rgb-center-mlp'
  size: 64
  sensorSize: 128
  window: 7
  halfSpanM: number
  layers: Layer[]
  appearanceLayers: Layer[]
  classes: string[]
  thresholds: {
    full: number
    weak: number
    partial: number
    separationPx: number
    borderPx: number
    evidence: number
    evidenceCount: number
  }
  trainingSeed: number
  trainRenderSeed: number
  validationRenderSeed: number
  trainingImages: number
  validationImages: number
  trainRawRgbSha256: string
  validationRawRgbSha256: string
  architecture: string
}
const expect: (v: unknown, msg: string) => asserts v = (v, msg) => {
  if (!v) throw new Error('Learned marker grounder: ' + msg)
}
function layersValid(layers: Layer[], shape: number[]) {
  return (
    Array.isArray(layers) &&
    layers.length === shape.length - 1 &&
    layers.every(
      (l, i) =>
        l.inputs === shape[i] &&
        l.outputs === shape[i + 1] &&
        l.weights.length === l.inputs * l.outputs &&
        l.bias.length === l.outputs &&
        l.weights.every(Number.isFinite) &&
        l.bias.every(Number.isFinite),
    )
  )
}
export function validateGrounder(raw: unknown): GrounderArtifact {
  const a = raw as GrounderArtifact
  expect(
    a?.schema === 1 &&
      a.kind === 'learned-planar-rgb-center-mlp' &&
      a.size === 64 &&
      a.sensorSize === 128 &&
      a.window === 7 &&
      a.halfSpanM === 2.1,
    'model identity and sensor calibration',
  )
  expect(
    layersValid(a.layers, [147, 32, 16, 7]) && layersValid(a.appearanceLayers, [3, 12, 4]),
    'finite checked layer shapes',
  )
  expect(
    a.classes.join() ===
      'background,red-center,green-center,blue-center,red-uncertain,green-uncertain,blue-uncertain',
    'class order',
  )
  const t = a.thresholds
  expect(
    [t.full, t.weak, t.partial, t.evidence].every((x) => Number.isFinite(x) && x > 0 && x < 1) &&
      t.full > t.weak &&
      t.separationPx === 3.3 &&
      t.borderPx === 4 &&
      Number.isInteger(t.evidenceCount) &&
      t.evidenceCount >= 1 &&
      t.evidenceCount <= 4,
    'confidence/abstention calibration',
  )
  expect(
    a.trainingSeed === 77213 &&
      a.trainRenderSeed === 73111 &&
      a.validationRenderSeed === 73112 &&
      a.trainingImages === 320 &&
      a.validationImages === 96,
    'training provenance',
  )
  return a
}
export async function loadGrounder(bytes: Uint8Array) {
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('')
  expect(hash === GROUND_MODEL_SHA256, 'artifact digest')
  return new LearnedMarkerGrounder(validateGrounder(JSON.parse(new TextDecoder().decode(bytes))))
}
const GROUND_MODEL_SHA256 = 'f6ef88cf7055b8aa0da3e7ab0e47215696e438294d302f7bfc4d93316be69466'
type RuntimeLayer = { w: Float32Array; b: Float32Array; inputs: number; outputs: number }
function compileLayers(layers: Layer[]): RuntimeLayer[] {
  return layers.map((l) => ({
    w: Float32Array.from(l.weights),
    b: Float32Array.from(l.bias),
    inputs: l.inputs,
    outputs: l.outputs,
  }))
}
class Network {
  private layers: RuntimeLayer[]
  private buffers: Float32Array[]
  constructor(layers: Layer[]) {
    this.layers = compileLayers(layers)
    this.buffers = layers.map((l) => new Float32Array(l.outputs))
  }
  predict(input: Float32Array) {
    let x = input
    for (let l = 0; l < this.layers.length; l++) {
      const layer = this.layers[l],
        y = this.buffers[l]
      for (let j = 0; j < layer.outputs; j++) {
        let v = layer.b[j],
          offset = j * layer.inputs
        for (let i = 0; i < layer.inputs; i++) v += layer.w[offset + i] * x[i]
        y[j] = l < this.layers.length - 1 ? Math.max(0, v) : v
      }
      x = y
    }
    const max = Math.max(...x)
    let sum = 0
    for (let i = 0; i < x.length; i++) {
      x[i] = Math.exp(x[i] - max)
      sum += x[i]
    }
    for (let i = 0; i < x.length; i++) x[i] /= sum
    return x
  }
}
type Candidate = { x: number; y: number; center: Float32Array; evidence: Float32Array }
const dist = (a: Candidate, b: Candidate) => Math.hypot(a.x - b.x, a.y - b.y)
export class LearnedMarkerGrounder {
  private center: Network
  private appearance: Network
  constructor(readonly artifact: GrounderArtifact) {
    this.center = new Network(artifact.layers)
    this.appearance = new Network(artifact.appearanceLayers)
  }
  read(rgba: Uint8Array): SceneReading {
    expect(rgba.length === 128 * 128 * 4, 'invalid actual camera frame shape')
    // Same two-by-two spatial pooling as training; camera remains bottom-up.
    const rgb = new Float32Array(64 * 64 * 3)
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const a = (2 * y * 128 + 2 * x) * 4,
          b = a + 4,
          c = a + 128 * 4,
          d = c + 4,
          p = (y * 64 + x) * 3
        for (let k = 0; k < 3; k++)
          rgb[p + k] =
            ((rgba[a + 3] >= 128 ? rgba[a + k] : 0) +
              (rgba[b + 3] >= 128 ? rgba[b + k] : 0) +
              (rgba[c + 3] >= 128 ? rgba[c + k] : 0) +
              (rgba[d + 3] >= 128 ? rgba[d + k] : 0)) /
            (4 * 255)
      }
    const candidates: Candidate[] = [],
      patch = new Float32Array(147),
      px = new Float32Array(3)
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const pi = (y * 64 + x) * 3
        // Skip empty background only, independent of target color.
        if (Math.max(rgb[pi], rgb[pi + 1], rgb[pi + 2]) <= 0.014) continue
        let p = 0
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const yy = y + dy,
              xx = x + dx
            if (xx < 0 || xx >= 64 || yy < 0 || yy >= 64) {
              patch[p++] = 0
              patch[p++] = 0
              patch[p++] = 0
            } else {
              const j = 3 * (yy * 64 + xx)
              patch[p++] = rgb[j]
              patch[p++] = rgb[j + 1]
              patch[p++] = rgb[j + 2]
            }
          }
        px.set(rgb.subarray(pi, pi + 3))
        candidates.push({
          x,
          y,
          center: Float32Array.from(this.center.predict(patch)),
          evidence: Float32Array.from(this.appearance.predict(px)),
        })
      }
    const markers: Marker[] = [],
      uncertain: MarkerColor[] = [],
      t = this.artifact.thresholds,
      res = 4.2 / 64
    for (let k = 0; k < 3; k++) {
      const color = COLORS[k],
        f = k + 1,
        u = k + 4
      const sorted = candidates.slice().sort((a, b) => b.center[f] - a.center[f]),
        peaks: Candidate[] = []
      for (const c of sorted) {
        if (c.center[f] < t.full) break
        if (peaks.every((p) => dist(p, c) > t.separationPx)) peaks.push(c)
      }
      if (peaks.length > 1) {
        uncertain.push(color)
        continue
      }
      if (!peaks.length) {
        if (
          candidates.some((c) => c.center[f] >= t.weak || c.center[u] >= t.partial) ||
          candidates.filter((c) => c.evidence[f] >= t.evidence).length >= t.evidenceCount
        )
          uncertain.push(color)
        continue
      }
      const peak = peaks[0],
        outside = candidates.filter((c) => dist(c, peak) > t.separationPx)
      if (
        peak.x < t.borderPx ||
        peak.x > 63 - t.borderPx ||
        peak.y < t.borderPx ||
        peak.y > 63 - t.borderPx ||
        outside.some((c) => c.center[f] >= t.weak || c.center[u] >= t.partial) ||
        outside.filter((c) => c.evidence[f] >= t.evidence).length >= t.evidenceCount
      ) {
        uncertain.push(color)
        continue
      }
      const region = candidates.filter(
        (c) => dist(c, peak) <= 2 && c.center[f] >= Math.max(t.weak, t.full * 0.65),
      )
      let sx = 0,
        sy = 0,
        w = 0
      for (const c of region) {
        const q = c.center[f]
        sx += (c.x + 0.5) * q
        sy += (c.y + 0.5) * q
        w += q
      }
      expect(w > 0, 'nonempty confident center region')
      const forward = (sy / w - 32) * res,
        left = (32 - sx / w) * res
      markers.push({ color, forward, left, range: Math.hypot(forward, left), area: region.length })
    }
    return { markers, uncertain }
  }
}

/** Learned positions remain the only position estimates in this optional
 * mode. The prior deterministic detector can veto a disagreement or its
 * own ambiguity, not manufacture a target or replace a learned location.
 * Absence disagreement is unsafe for an otherwise-branch, hence uncertain. */
export function conservativeLearnedReading(learned: SceneReading, baseline: SceneReading): SceneReading {
  const markers: Marker[] = [],
    uncertain: MarkerColor[] = []
  for (const color of COLORS) {
    const a = learned.markers.find((m) => m.color === color),
      b = baseline.markers.find((m) => m.color === color)
    if (
      learned.uncertain.includes(color) ||
      baseline.uncertain.includes(color) ||
      (!a && !!b) ||
      (a && b && Math.hypot(a.forward - b.forward, a.left - b.left) > 0.18)
    ) {
      uncertain.push(color)
      continue
    }
    if (a) markers.push(a)
  }
  return { markers, uncertain }
}

/** Holdout found one false visible decision even when the prior detector agreed.
 * Diagnostic modes must never dispatch language-driven motion/conditionals.
 * Queries and explicit stop remain available, as do independent manual controls. */
export function enforceDiagnosticOnly(
  instruction: Instruction,
  mode: 'baseline' | 'learned' | 'visibility-v2',
  challenge: 'plain' | 'dim' | 'clutter',
) {
  if (
    (mode !== 'baseline' || challenge !== 'plain') &&
    instruction.kind !== 'query' &&
    instruction.kind !== 'stop'
  )
    throw new Error(
      'RGB diagnostic mode is read-only. Return to the deterministic baseline and plain paint before starting a language motion or conditional.',
    )
}
