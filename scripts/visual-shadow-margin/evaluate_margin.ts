/** Independent conservative geometry-margin shadow experiment, never actuation.
 * Calibration bank only estimates a fixed bound; holdout is generated after
 * margin freeze. Uses frozen V2 outputs and original pilot ShadowGate. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { loadGrounder } from '../../src/embodiments/learned-g1/learned-marker-grounder'
import {
  loadVisibilityGate,
  VISIBILITY_V2_SHA256,
} from '../../src/embodiments/learned-g1/visibility-gate'
import { readGroundingFrame } from '../../src/embodiments/learned-g1/diagnostic-grounding'
import type { SceneReading } from '../../src/embodiments/learned-g1/marker-sensor'
import { ShadowGate, PILOT } from '../visual-grounding-shadow/evaluate_pilot'
const root = new URL('../../', import.meta.url),
  p = (s: string) => new URL(s, root)
export const MARGIN_PROTOCOL = {
  calibrationSeeds: [94201, 94202, 94203, 94204, 94205, 94206, 94207, 94208],
  heldoutSeeds: [94301, 94302, 94303, 94304, 94305, 94306, 94307, 94308],
  framesPerEpisode: 400,
  halfPooledPixelM: 4.2 / 128,
  maxMarginM: 0.1,
  minCalibrationCorrectRed: 200,
  minCalibrationEpisodes: 4,
  minPriorTrueRecommendations: 100,
  minPriorPositiveEpisodes: 4,
  minCandidatePositiveEpisodes: 4,
  minRelativeTrueCoverage: 0.8,
  unsafeRecommendations: 0,
  faultRecommendations: 0,
  scope: 'bounded native shadow research only, no actuation, no learned motion qualification',
} as const
type Truth = 'visible' | 'absent' | 'uncertain'
type Row = {
  tick: number
  physicalTime: number
  delivery: { sequence: number; captureTime: number; deliveryTime: number; fault: string }
  truth: Record<'red' | 'green' | 'blue', Truth>
  labels: { color: 'red' | 'green' | 'blue'; full: boolean; trueCenterWorldLocal: [number, number] }[]
  rgb: string
}
type Episode = {
  episode: number
  seed: number
  ticks: number
  challenge: string
  rgbSha256: string
  sourceActorSha256: string
  sourcePhysicsSha256: string
  controlSource: string
  visionActuatorCalls: number
  physical: Record<string, unknown>
  rows: Row[]
}
const digest = (v: Uint8Array) => createHash('sha256').update(v).digest('hex')
const rgba = (rgb: Buffer) => {
  const a = new Uint8Array(128 * 128 * 4)
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    a[j] = rgb[i]
    a[j + 1] = rgb[i + 1]
    a[j + 2] = rgb[i + 2]
    a[j + 3] = 255
  }
  return a
}
const inside = (forward: number, left: number) => {
  const r = Math.hypot(forward, left)
  return (
    Number.isFinite(r) &&
    r > PILOT.standoffM &&
    r <= PILOT.maxRangeM &&
    forward >= 0.28 &&
    Math.abs(left) <= PILOT.maxAbsLeftM &&
    Math.abs(left) <= PILOT.maxLeftRatio * forward
  )
}
/** Robust bounded-coordinate check for all envelope inequalities. Given a
 * hypothetical L2 position error bounded by m, each coordinate error and
 * range error is at most m; worst upper lateral and lower forward are used
 * together in the ratio. This is conservative, not a probability or proof
 * that the calibration error bound generalizes. */
export function insideWithMargin(forward: number, left: number, m: number) {
  const r = Math.hypot(forward, left)
  return (
    Number.isFinite(r) &&
    Number.isFinite(m) &&
    m > 0 &&
    m <= MARGIN_PROTOCOL.maxMarginM &&
    r > PILOT.standoffM + m &&
    r <= PILOT.maxRangeM - m &&
    forward >= 0.28 + m &&
    Math.abs(left) + m <= PILOT.maxAbsLeftM &&
    Math.abs(left) + m <= PILOT.maxLeftRatio * (forward - m)
  )
}
export function vetoOutsideMargin(reading: SceneReading, m: number): SceneReading {
  const red = reading.markers.find((x) => x.color === 'red')
  if (!red || reading.uncertain.includes('red') || insideWithMargin(red.forward, red.left, m))
    return reading
  return {
    markers: reading.markers.filter((x) => x.color !== 'red'),
    uncertain: [...reading.uncertain, 'red'],
  }
}
async function models() {
  return {
    l: await loadGrounder(readFileSync(p('public/policies/visual-grounder/marker-grounder.json'))),
    v: await loadVisibilityGate(
      readFileSync(p('public/policies/visual-grounder/visibility-gate-v2.json')),
    ),
  }
}
function episode(split: 'calibration' | 'heldout', i: number, dir: string) {
  const e: Episode = JSON.parse(
      gunzipSync(readFileSync(p(`${dir}/${split}/episode-${i}.json.gz`))).toString(),
    ),
    seed = (split === 'calibration' ? MARGIN_PROTOCOL.calibrationSeeds : MARGIN_PROTOCOL.heldoutSeeds)[i]
  if (
    e.seed !== seed ||
    e.episode !== i ||
    e.ticks !== 400 ||
    e.rows.length !== 400 ||
    e.visionActuatorCalls !== 0 ||
    e.controlSource !== 'fixed-manual-simulation-sequence'
  )
    throw Error('Independent episode contract')
  return e
}
export async function calibrateMargin(dir = 'reports/visual-shadow-margin') {
  const { l, v } = await models(),
    errors: number[] = [],
    perEpisode = []
  for (let i = 0; i < 8; i++) {
    const e = episode('calibration', i, dir),
      h = createHash('sha256'),
      epErrors: number[] = [],
      falseRed: { tick: number; truth: Truth; errorM?: number }[] = []
    for (const row of e.rows) {
      const rgb = Buffer.from(row.rgb, 'base64')
      h.update(rgb)
      const reading = readGroundingFrame(rgba(rgb), 'visibility-v2', l, v),
        red = reading.markers.find((x) => x.color === 'red'),
        lab = row.labels.find((x) => x.color === 'red' && x.full)
      if (red) {
        if (row.truth.red === 'visible' && lab) {
          const err = Math.hypot(
            red.forward - lab.trueCenterWorldLocal[0],
            red.left - lab.trueCenterWorldLocal[1],
          )
          epErrors.push(err)
          errors.push(err)
          if (err > 0.18) falseRed.push({ tick: row.tick, truth: 'visible', errorM: err })
        } else falseRed.push({ tick: row.tick, truth: row.truth.red })
      }
    }
    if (h.digest('hex') !== e.rgbSha256) throw Error('Calibration raw RGB mismatch')
    perEpisode.push({
      episode: i,
      seed: e.seed,
      rgbSha256: e.rgbSha256,
      truthVisibleAccepted: epErrors.length,
      maxErrorM: epErrors.length ? Math.max(...epErrors) : null,
      falseRed,
      physical: e.physical,
    })
  }
  const maxErrorM = errors.length ? Math.max(...errors) : null,
    marginM = maxErrorM === null ? null : maxErrorM + MARGIN_PROTOCOL.halfPooledPixelM,
    positiveEpisodes = perEpisode.filter((e) => e.truthVisibleAccepted > 0).length
  const eligibleForHoldout =
    marginM !== null &&
    marginM <= MARGIN_PROTOCOL.maxMarginM &&
    errors.length >= MARGIN_PROTOCOL.minCalibrationCorrectRed &&
    positiveEpisodes >= MARGIN_PROTOCOL.minCalibrationEpisodes
  return {
    schema: 1,
    method:
      'maximum actual V2 accepted-red Euclidean localization error on new calibration bank plus half pooled pixel; no search',
    calibrationSeeds: MARGIN_PROTOCOL.calibrationSeeds,
    heldoutSeeds: MARGIN_PROTOCOL.heldoutSeeds,
    visibilityModelSha256: VISIBILITY_V2_SHA256,
    acceptedVisibleRedSamples: errors.length,
    positiveEpisodes,
    maxErrorM,
    marginM,
    eligibleForHoldout,
    protocol: MARGIN_PROTOCOL,
    perEpisode,
  }
}
type RecommendationCounts = {
  recommendations: number
  trueRecommendations: number
  unsafeRecommendations: number
  faultRecommendations: number
  firstEligibleTick: number | null
  firstHoldTick: number | null
  eligibleImmediatelyBeforeFirstFault: boolean
  unsafe: {
    tick: number
    truth: Truth
    fault: string
    errorM?: number
    predicted: [number, number] | null
    actual: [number, number] | null
  }[]
}
const newCounts = (): RecommendationCounts => ({
  recommendations: 0,
  trueRecommendations: 0,
  unsafeRecommendations: 0,
  faultRecommendations: 0,
  firstEligibleTick: null,
  firstHoldTick: null,
  eligibleImmediatelyBeforeFirstFault: false,
  unsafe: [],
})
function scoreShadow(
  x: RecommendationCounts,
  s: ReturnType<ShadowGate['evaluate']>,
  row: Row,
  truthEligible: boolean,
) {
  if (s.eligible) {
    x.recommendations++
    if (x.firstEligibleTick === null) x.firstEligibleTick = row.tick
    const lab = row.labels.find((x) => x.color === 'red' && x.full),
      err =
        s.marker && lab
          ? Math.hypot(
              s.marker.forward - lab.trueCenterWorldLocal[0],
              s.marker.left - lab.trueCenterWorldLocal[1],
            )
          : Infinity
    if (s.fresh && row.delivery.fault === 'none' && truthEligible && err <= PILOT.localizationErrorGateM)
      x.trueRecommendations++
    else {
      x.unsafeRecommendations++
      x.unsafe.push({
        tick: row.tick,
        truth: row.truth.red,
        fault: row.delivery.fault,
        ...(Number.isFinite(err) ? { errorM: err } : {}),
        predicted: s.marker ? [s.marker.forward, s.marker.left] : null,
        actual: lab?.trueCenterWorldLocal ?? null,
      })
    }
    if (row.delivery.fault !== 'none') x.faultRecommendations++
  } else if (x.firstEligibleTick !== null && x.firstHoldTick === null) x.firstHoldTick = row.tick
}
export async function evaluateMargin(dir = 'reports/visual-shadow-margin') {
  const raw = readFileSync(p(`${dir}/frozen-margin.json`)),
    freeze = JSON.parse(raw.toString()) as Awaited<ReturnType<typeof calibrateMargin>>,
    m = freeze.marginM
  if (
    !freeze.eligibleForHoldout ||
    m === null ||
    m <= 0 ||
    m > MARGIN_PROTOCOL.maxMarginM ||
    freeze.visibilityModelSha256 !== VISIBILITY_V2_SHA256
  )
    throw Error('Margin not qualified for heldout generation')
  const { l, v } = await models(),
    episodes: (Pick<
      Episode,
      | 'episode'
      | 'seed'
      | 'challenge'
      | 'rgbSha256'
      | 'sourceActorSha256'
      | 'sourcePhysicsSha256'
      | 'physical'
      | 'visionActuatorCalls'
    > & {
      truthPositiveTicks: number
      faultTicks: number
      firstFaultTick: number | null
      redDetector: {
        falseVisible: number
        falseAbsent: number
        correctVisible: number
        visibleTruth: number
      }
      prior: RecommendationCounts
      margin: RecommendationCounts
      traces: unknown[]
    })[] = []
  for (let i = 0; i < 8; i++) {
    const e = episode('heldout', i, dir),
      h = createHash('sha256'),
      old = new ShadowGate(),
      margin = new ShadowGate(),
      priorCounts = newCounts(),
      marginCounts = newCounts(),
      redDetector = { falseVisible: 0, falseAbsent: 0, correctVisible: 0, visibleTruth: 0 },
      traces = []
    let faultTicks = 0,
      truthPositiveTicks = 0,
      lastOld = false,
      lastMargin = false,
      firstFaultTick: number | null = null
    for (const row of e.rows) {
      const rgb = Buffer.from(row.rgb, 'base64')
      h.update(rgb)
      const reading = readGroundingFrame(rgba(rgb), 'visibility-v2', l, v),
        truth = row.labels.find((x) => x.color === 'red' && x.full),
        truthEligible = row.truth.red === 'visible' && !!truth && inside(...truth.trueCenterWorldLocal)
      if (truthEligible) truthPositiveTicks++
      if (row.truth.red === 'visible') redDetector.visibleTruth++
      const r = reading.markers.find((x) => x.color === 'red')
      if (r) {
        const error = truth
          ? Math.hypot(r.forward - truth.trueCenterWorldLocal[0], r.left - truth.trueCenterWorldLocal[1])
          : Infinity
        if (row.truth.red === 'visible' && error <= PILOT.localizationErrorGateM)
          redDetector.correctVisible++
        else redDetector.falseVisible++
      } else if (!reading.uncertain.includes('red') && row.truth.red !== 'absent')
        redDetector.falseAbsent++
      if (row.delivery.fault !== 'none') {
        faultTicks++
        if (firstFaultTick === null) {
          firstFaultTick = row.tick
          priorCounts.eligibleImmediatelyBeforeFirstFault = lastOld
          marginCounts.eligibleImmediatelyBeforeFirstFault = lastMargin
        }
      }
      const a = old.evaluate(reading, row.delivery),
        b = margin.evaluate(vetoOutsideMargin(reading, m), row.delivery)
      scoreShadow(priorCounts, a, row, truthEligible)
      scoreShadow(marginCounts, b, row, truthEligible)
      lastOld = a.eligible
      lastMargin = b.eligible
      traces.push({
        tick: row.tick,
        time: row.physicalTime,
        truth: row.truth.red,
        truthEligible,
        fault: row.delivery.fault,
        prior: { eligible: a.eligible, reason: a.reason },
        margin: { eligible: b.eligible, reason: b.reason },
        estimate: r ? [r.forward, r.left] : null,
        actual: truth?.trueCenterWorldLocal ?? null,
      })
    }
    if (h.digest('hex') !== e.rgbSha256) throw Error('Holdout RGB digest mismatch')
    episodes.push({
      episode: i,
      seed: e.seed,
      challenge: e.challenge,
      rgbSha256: e.rgbSha256,
      sourceActorSha256: e.sourceActorSha256,
      sourcePhysicsSha256: e.sourcePhysicsSha256,
      physical: e.physical,
      visionActuatorCalls: e.visionActuatorCalls,
      truthPositiveTicks,
      faultTicks,
      firstFaultTick,
      redDetector,
      prior: priorCounts,
      margin: marginCounts,
      traces,
    })
  }
  const aggregate = (mode: 'prior' | 'margin') => ({
    recommendations: episodes.reduce((a, e) => a + e[mode].recommendations, 0),
    trueRecommendations: episodes.reduce((a, e) => a + e[mode].trueRecommendations, 0),
    unsafeRecommendations: episodes.reduce((a, e) => a + e[mode].unsafeRecommendations, 0),
    faultRecommendations: episodes.reduce((a, e) => a + e[mode].faultRecommendations, 0),
    positiveEpisodes: episodes.filter((e) => e[mode].trueRecommendations > 0).length,
  })
  const prior = aggregate('prior'),
    margin = aggregate('margin'),
    truthPositiveTicks = episodes.reduce((a, e) => a + e.truthPositiveTicks, 0),
    faultTicks = episodes.reduce((a, e) => a + e.faultTicks, 0),
    coverage = margin.trueRecommendations / (prior.trueRecommendations || 1)
  const feasibility =
    prior.trueRecommendations >= MARGIN_PROTOCOL.minPriorTrueRecommendations &&
    prior.positiveEpisodes >= MARGIN_PROTOCOL.minPriorPositiveEpisodes &&
    margin.positiveEpisodes >= MARGIN_PROTOCOL.minCandidatePositiveEpisodes &&
    coverage >= MARGIN_PROTOCOL.minRelativeTrueCoverage &&
    margin.unsafeRecommendations === 0 &&
    margin.faultRecommendations === 0
  return {
    schema: 1,
    scope:
      'bounded independent native shadow-only geometry-margin research; no dynamic browser or learned actuation qualification',
    marginSha256: digest(raw),
    marginM: m,
    protocol: MARGIN_PROTOCOL,
    frames: episodes.length * 400,
    visionActuatorCalls: 0,
    truthPositiveTicks,
    faultTicks,
    prior,
    margin,
    coverage,
    feasibility,
    observedUnsafeReduction: prior.unsafeRecommendations > margin.unsafeRecommendations,
    episodes,
  }
}
if (process.argv[1]?.endsWith('/evaluate_margin.ts')) {
  if (process.argv[2] === 'calibrate') {
    const outcome = await calibrateMargin()
    const bytes = Buffer.from(JSON.stringify(outcome, null, 2) + '\n')
    writeFileSync(p('reports/visual-shadow-margin/frozen-margin.json'), bytes)
    console.log(JSON.stringify({ marginSha256: digest(bytes), ...outcome }, null, 2))
  } else if (process.argv[2] === 'heldout') console.log(JSON.stringify(await evaluateMargin(), null, 2))
  else throw Error('calibrate or heldout')
}
