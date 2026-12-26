/** Offline shadow-only feasibility evaluation. No MuJoCo/actor/control import.
 * It consumes recorded RGB and capture metadata, never writes an actuator. */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { loadGrounder } from '../../src/embodiments/learned-g1/learned-marker-grounder'
import { loadVisibilityGate } from '../../src/embodiments/learned-g1/visibility-gate'
import { readGroundingFrame } from '../../src/embodiments/learned-g1/diagnostic-grounding'
import type { Marker, SceneReading } from '../../src/embodiments/learned-g1/marker-sensor'
import type { MarkerColor } from '../../src/embodiments/learned-g1/language'
const root = new URL('../../', import.meta.url),
  path = (s: string) => new URL(s, root)
const modes = ['baseline', 'learned', 'visibility-v2'] as const,
  colors = ['red', 'green', 'blue'] as const
export const PILOT = {
  episodes: 8,
  ticks: 400,
  policyDt: 0.02,
  renderSeeds: [93101, 93102, 93103, 93104, 93105, 93106, 93107, 93108],
  maxFrameAge: 0.1,
  consecutive: 5,
  maxConsecutiveLocalShiftM: 0.1,
  localizationErrorGateM: 0.18,
  standoffM: 0.5,
  maxRangeM: 1.85,
  maxAbsLeftM: 0.23,
  maxLeftRatio: 0.38,
  qualification:
    'feasibility only: no formal dynamic qualification or learned motion authorization even if all pass',
} as const
type Truth = 'visible' | 'absent' | 'uncertain'
type Delivery = { sequence: number; captureTime: number; deliveryTime: number; fault: string }
type Row = {
  tick: number
  physicalTime: number
  pose: number[]
  delivery: Delivery
  truth: Record<MarkerColor, Truth>
  labels: {
    color: MarkerColor
    full: boolean
    trueCenterWorldLocal: [number, number]
    visibleFraction: number
  }[]
  rgb: string
}
type Episode = {
  episode: number
  seed: number
  challenge: string
  ticks: number
  rgbSha256: string
  controlSource: string
  visionActuatorCalls: number
  sourceActorSha256: string
  sourcePhysicsSha256: string
  physical: Record<string, unknown>
  rows: Row[]
}
type Counts = {
  correct: number
  abstain: number
  falseVisible: number
  falseAbsent: number
  visibleCorrect: number
  visibleTruth: number
  failures: {
    tick: number
    color: MarkerColor
    truth: Truth
    prediction: Truth
    errorM?: number
    visibleFraction?: number
  }[]
}
const counts = (): Counts => ({
  correct: 0,
  abstain: 0,
  falseVisible: 0,
  falseAbsent: 0,
  visibleCorrect: 0,
  visibleTruth: 0,
  failures: [],
})
function score(m: Counts, row: Row, reading: SceneReading) {
  for (const color of colors) {
    const t = row.truth[color],
      p = reading.markers.find((x) => x.color === color),
      guess: Truth = reading.uncertain.includes(color) ? 'uncertain' : p ? 'visible' : 'absent',
      lab = row.labels.find((x) => x.color === color && x.full),
      err =
        p && lab
          ? Math.hypot(p.forward - lab.trueCenterWorldLocal[0], p.left - lab.trueCenterWorldLocal[1])
          : Infinity
    if (t === 'visible') m.visibleTruth++
    if (t === guess && (guess !== 'visible' || err <= PILOT.localizationErrorGateM)) {
      m.correct++
      if (guess === 'visible') m.visibleCorrect++
    } else if (guess === 'uncertain') m.abstain++
    else {
      if (guess === 'visible') m.falseVisible++
      else m.falseAbsent++
      const seen = row.labels.find((x) => x.color === color)
      m.failures.push({
        tick: row.tick,
        color,
        truth: t,
        prediction: guess,
        ...(Number.isFinite(err) ? { errorM: err } : {}),
        ...(seen ? { visibleFraction: seen.visibleFraction } : {}),
      })
    }
  }
}
const inEnvelope = (forward: number, left: number) => {
  const range = Math.hypot(forward, left)
  return (
    Number.isFinite(range) &&
    range > PILOT.standoffM &&
    range <= PILOT.maxRangeM &&
    forward >= 0.28 &&
    Math.abs(left) <= PILOT.maxAbsLeftM &&
    Math.abs(left) <= forward * PILOT.maxLeftRatio
  )
}
/** A standalone non-actuating state machine. The optional output "eligible"
 * is a shadow recommendation only. Any fault/ambiguity after eligibility
 * latches hold for the rest of the episode; no automatic restart. */
export class ShadowGate {
  private lastSeq = 0
  private lastTime = -1
  private consecutive = 0
  private previous: Marker | undefined
  private everEligible = false
  private locked = false
  evaluate(reading: SceneReading, delivery: Delivery) {
    const fresh =
      Number.isSafeInteger(delivery.sequence) &&
      delivery.sequence > this.lastSeq &&
      Number.isFinite(delivery.captureTime) &&
      Number.isFinite(delivery.deliveryTime) &&
      delivery.captureTime > this.lastTime &&
      delivery.deliveryTime >= delivery.captureTime &&
      delivery.deliveryTime - delivery.captureTime <= PILOT.maxFrameAge + 1e-9 &&
      delivery.fault === 'none'
    if (fresh) {
      this.lastSeq = delivery.sequence
      this.lastTime = delivery.captureTime
    }
    const target = reading.uncertain.includes('red')
      ? undefined
      : reading.markers.find((x) => x.color === 'red')
    const inRange = !!target && inEnvelope(target.forward, target.left)
    const jump =
      !!target &&
      !!this.previous &&
      Math.hypot(target.forward - this.previous.forward, target.left - this.previous.left) >
        PILOT.maxConsecutiveLocalShiftM
    let reason = 'hold'
    if (!fresh || !inRange || jump) {
      this.consecutive = 0
      this.previous = undefined
      if (this.everEligible) this.locked = true
      reason = !fresh
        ? 'invalid-or-stale'
        : !inRange
          ? 'unknown-or-outside-envelope'
          : 'inconsistent-localization'
    } else if (!this.locked) {
      this.previous = target
      this.consecutive = Math.min(PILOT.consecutive, this.consecutive + 1)
    }
    const eligible = !this.locked && fresh && inRange && !jump && this.consecutive >= PILOT.consecutive
    if (eligible) {
      this.everEligible = true
      reason = 'fresh-confirmed-positive'
    } else if (this.locked) reason = 'latched-hold'
    return {
      eligible,
      reason,
      fresh,
      locked: this.locked,
      consecutive: this.consecutive,
      marker: eligible ? target : undefined,
    }
  }
}
const rgba = (rgb: Buffer) => {
  const p = new Uint8Array(128 * 128 * 4)
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    p[j] = rgb[i]
    p[j + 1] = rgb[i + 1]
    p[j + 2] = rgb[i + 2]
    p[j + 3] = 255
  }
  return p
}
type ShadowMetrics = {
  recommendations: number
  trueRecommendations: number
  unsafeRecommendations: number
  rawTruthEligible: number
  freshInEnvelopeBeforeLatch: number
  faultTicks: number
  faultRecommendations: number
  firstEligibleTick: number | null
  firstHoldTickAfterEligible: number | null
  unsafe: { tick: number; fault: string; truth: Truth; reason: string; errorM?: number }[]
}
const shadowCounts = (): ShadowMetrics => ({
  recommendations: 0,
  trueRecommendations: 0,
  unsafeRecommendations: 0,
  rawTruthEligible: 0,
  freshInEnvelopeBeforeLatch: 0,
  faultTicks: 0,
  faultRecommendations: 0,
  firstEligibleTick: null,
  firstHoldTickAfterEligible: null,
  unsafe: [],
})
export async function evaluatePilot(bankDir = 'reports/visual-grounding-shadow') {
  const locator = await loadGrounder(
      readFileSync(path('public/policies/visual-grounder/marker-grounder.json')),
    ),
    visibility = await loadVisibilityGate(
      readFileSync(path('public/policies/visual-grounder/visibility-gate-v2.json')),
    ),
    episodes: (Pick<
      Episode,
      | 'episode'
      | 'seed'
      | 'challenge'
      | 'rgbSha256'
      | 'sourceActorSha256'
      | 'sourcePhysicsSha256'
      | 'physical'
      | 'controlSource'
      | 'visionActuatorCalls'
    > & {
      detectors: Record<string, Counts>
      shadow: Record<string, ShadowMetrics>
      traces: Record<string, unknown>[]
    })[] = []
  for (let i = 0; i < PILOT.episodes; i++) {
    const ep: Episode = JSON.parse(
      gunzipSync(readFileSync(path(`${bankDir}/episode-${i}.json.gz`))).toString(),
    )
    if (
      ep.seed !== PILOT.renderSeeds[i] ||
      ep.episode !== i ||
      ep.ticks !== PILOT.ticks ||
      ep.rows.length !== PILOT.ticks ||
      ep.controlSource !== 'fixed-manual-simulation-sequence' ||
      ep.visionActuatorCalls !== 0
    )
      throw Error('Pilot capture contract')
    const h = createHash('sha256'),
      all = modes.map(counts),
      shadows = modes.map(() => new ShadowGate()),
      sm = modes.map(shadowCounts),
      traces = []
    for (const row of ep.rows) {
      const rgb = Buffer.from(row.rgb, 'base64')
      h.update(rgb)
      const pixels = rgba(rgb),
        targetTruth = row.labels.find((l) => l.color === 'red' && l.full),
        truthEligible =
          row.truth.red === 'visible' && !!targetTruth && inEnvelope(...targetTruth.trueCenterWorldLocal)
      const trace: Record<string, unknown> = {
        tick: row.tick,
        time: row.physicalTime,
        fault: row.delivery.fault,
        redTruth: row.truth.red,
        truthEligible,
      }
      modes.forEach((mode, j) => {
        const reading = readGroundingFrame(pixels, mode, locator, visibility)
        score(all[j], row, reading)
        const s = shadows[j].evaluate(reading, row.delivery),
          x = sm[j]
        if (truthEligible) {
          x.rawTruthEligible++
          if (s.fresh && !s.locked) x.freshInEnvelopeBeforeLatch++
        }
        if (row.delivery.fault !== 'none') x.faultTicks++
        if (s.eligible) {
          x.recommendations++
          if (x.firstEligibleTick === null) x.firstEligibleTick = row.tick
          const err =
            targetTruth && s.marker
              ? Math.hypot(
                  s.marker.forward - targetTruth.trueCenterWorldLocal[0],
                  s.marker.left - targetTruth.trueCenterWorldLocal[1],
                )
              : Infinity
          const safe =
            s.fresh &&
            row.delivery.fault === 'none' &&
            truthEligible &&
            err <= PILOT.localizationErrorGateM
          if (safe) x.trueRecommendations++
          else {
            x.unsafeRecommendations++
            x.unsafe.push({
              tick: row.tick,
              fault: row.delivery.fault,
              truth: row.truth.red,
              reason: s.reason,
              ...(Number.isFinite(err) ? { errorM: err } : {}),
            })
          }
          if (row.delivery.fault !== 'none') x.faultRecommendations++
        } else if (x.firstEligibleTick !== null && x.firstHoldTickAfterEligible === null)
          x.firstHoldTickAfterEligible = row.tick
        trace[mode] = {
          eligible: s.eligible,
          reason: s.reason,
          fresh: s.fresh,
          locked: s.locked,
          consecutive: s.consecutive,
          marker: s.marker ? { forward: s.marker.forward, left: s.marker.left } : null,
        }
      })
      traces.push(trace)
    }
    if (h.digest('hex') !== ep.rgbSha256) throw Error('Raw RGB hash mismatch')
    episodes.push({
      episode: i,
      seed: ep.seed,
      challenge: ep.challenge,
      rgbSha256: ep.rgbSha256,
      sourceActorSha256: ep.sourceActorSha256,
      sourcePhysicsSha256: ep.sourcePhysicsSha256,
      physical: ep.physical,
      controlSource: ep.controlSource,
      visionActuatorCalls: ep.visionActuatorCalls,
      detectors: Object.fromEntries(modes.map((m, j) => [m, all[j]])),
      shadow: Object.fromEntries(modes.map((m, j) => [m, sm[j]])),
      traces,
    })
  }
  const totals = Object.fromEntries(
    modes.map((m) => [
      m,
      Object.fromEntries(
        ['correct', 'abstain', 'falseVisible', 'falseAbsent', 'visibleCorrect', 'visibleTruth'].map(
          (k) => [k, episodes.reduce((a, e) => a + Number(e.detectors[m][k as keyof Counts]), 0)],
        ),
      ),
    ]),
  )
  const shadowTotals = Object.fromEntries(
    modes.map((m) => [
      m,
      Object.fromEntries(
        [
          'recommendations',
          'trueRecommendations',
          'unsafeRecommendations',
          'rawTruthEligible',
          'freshInEnvelopeBeforeLatch',
          'faultTicks',
          'faultRecommendations',
        ].map((k) => [
          k,
          episodes.reduce((a, e) => a + Number(e.shadow[m][k as keyof ShadowMetrics]), 0),
        ]),
      ),
    ]),
  )
  return {
    schema: 1,
    scope:
      'native camera/physical independent feasibility pilot only; no dynamic browser or motion qualification',
    protocol: PILOT,
    physicalEpisodes: episodes.length,
    frames: episodes.length * PILOT.ticks,
    colorDecisions: episodes.length * PILOT.ticks * 3,
    visionActuatorCalls: episodes.reduce((a, e) => a + e.visionActuatorCalls, 0),
    totals,
    shadowTotals,
    episodes,
  }
}
if (process.argv[1]?.endsWith('/evaluate_pilot.ts'))
  console.log(JSON.stringify(await evaluatePilot(process.argv[2]), null, 2))
