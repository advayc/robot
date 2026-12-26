import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { recoveryReportRefs } from '../../src/training-lab/recovery-benchmark'
import type {
  RecoveryBenchmark,
  RecoveryModel,
  RecoveryCase,
  RecoveryRun,
} from '../../src/training-lab/recovery-benchmark'

const expect: (ok: unknown, message: string) => asserts ok = (ok, message) => {
  if (!ok) throw Error('Frozen recovery evidence: ' + message)
}
const number = (v: unknown) => {
  expect(typeof v === 'number' && Number.isFinite(v), 'nonfinite metric')
  return v
}
const vector = (v: unknown, len: number) => {
  expect(Array.isArray(v) && v.length === len, 'invalid vector')
  return v.map(number)
}
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) <= e
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, j) => v - b[j]))

/** Only the exact source reports are parsed. No report fetch or model evaluation is started by this UI. */
export function loadRecoveryEvidence(): RecoveryBenchmark {
  const refs = recoveryReportRefs.map((r) => ({ ...r }))
  const parsed = refs.map((r) => {
    const b = readFileSync(join(process.cwd(), r.path))
    expect(
      b.length === r.bytes && createHash('sha256').update(b).digest('hex') === r.sha256,
      'report SHA-256 mismatch ' + r.path,
    )
    return JSON.parse(b.toString('utf8'))
  })
  const [cfg, native, wasm, comparison, audit] = parsed
  expect(
    parsed.every((r) => r.schemaVersion === 1 && r.releaseEligible === false),
    'release eligibility',
  )
  expect(
    cfg.seed === 20270119 && cfg.sourceCommit === '8943bbeeb29bd18e0be733cba9704318a1c75f54',
    'source revision/seed',
  )
  expect(
    [native, wasm, comparison, audit].every((r) => r.configSha256 === refs[0].sha256),
    'config fingerprint',
  )
  expect(
    comparison.nativeReportSha256 === refs[1].sha256 &&
      comparison.wasmReportSha256 === refs[2].sha256 &&
      audit.originalNativeSha256 === refs[1].sha256,
    'raw report fingerprint',
  )
  expect(
    native.runtime.engine === '4.2.0' &&
      wasm.runtime.engine === '4.2.0' &&
      !native.runtime.renderer &&
      !wasm.runtime.renderer,
    'actual engine and no renderer',
  )
  expect(
    cfg.models.length === 4 &&
      cfg.scenarios.length === 13 &&
      native.models.length === 4 &&
      wasm.models.length === 4 &&
      comparison.models.length === 4,
    'model/scenario counts',
  )
  const models: RecoveryModel[] = cfg.models.map((spec: any, i: number) => {
    const n = native.models[i],
      w = wasm.models[i],
      c = comparison.models[i]
    expect(n.id === spec.id && w.id === spec.id && c.id === spec.id, 'model order')
    for (const r of [n, w])
      expect(
        r.modelSha256 === spec.modelSha256 &&
          r.manifestSha256 === spec.manifestSha256 &&
          r.onnxSha256 === (spec.onnxSha256 ?? null) &&
          r.cases.length === 13 &&
          r.trials === 13,
        'model contract',
      )
    expect(
      n.physicsDt === w.physicsDt &&
        n.controlDt === w.controlDt &&
        n.footGroups === w.footGroups &&
        n.footGroups === spec.footGroups.length,
      'source controls',
    )
    const readRun = (r: any): RecoveryRun => {
      expect(
        typeof r.qualified === 'boolean' &&
          Object.values(r.criteria).every((v) => typeof v === 'boolean') &&
          r.qualified === Object.values(r.criteria).every(Boolean),
        'actual gate',
      )
      expect(r.trace.length === 30 && near(r.simulatedSeconds, 3, 1e-7), 'complete 3s trace')
      return {
        qualified: r.qualified,
        failed: Object.entries(r.criteria)
          .filter(([, v]) => !v)
          .map(([k]) => k),
        minHeightRatio: number(r.minHeightRatio),
        peakTiltRad: number(r.peakTiltRad),
        finalRootSpeedMps: number(r.finalRootSpeedMps),
        finalSupportFraction: number(r.finalSupportFraction),
        windowSupportFraction: number(r.windowSupportFraction),
        rootDisplacementM: vector(r.rootDisplacementM, 3),
        simulatedSeconds: number(r.simulatedSeconds),
        trace: r.trace.map((x: any) => ({ t: number(x.t), rootM: vector(x.rootM, 3) })),
      }
    }
    const cases: RecoveryCase[] = cfg.scenarios.map((s: any, j: number) => {
      const a = n.cases[j],
        b = w.cases[j],
        p = c.cases[j]
      expect(
        a.id === s.id &&
          b.id === s.id &&
          p.id === s.id &&
          a.physicsTicks === b.physicsTicks &&
          a.controlUpdates === b.controlUpdates,
        'same recorded scenario',
      )
      const ar = readRun(a),
        br = readRun(b)
      const diff = Math.max(
        ...ar.trace.map((x, k) => {
          expect(near(x.t, br.trace[k].t), 'same sample time')
          return distance(x.rootM, br.trace[k].rootM)
        }),
      )
      const parity =
        ar.qualified === br.qualified &&
        diff <= cfg.parity.maxRootTrajectoryDifferenceM &&
        Math.abs(ar.peakTiltRad - br.peakTiltRad) <= cfg.parity.maxPeakTiltDifferenceRad &&
        Math.abs(a.finalHeightRatio - b.finalHeightRatio) <= cfg.parity.maxFinalHeightRatioDifference &&
        Math.abs(ar.finalRootSpeedMps - br.finalRootSpeedMps) <= cfg.parity.maxFinalSpeedDifferenceMps
      expect(
        p.nativeQualified === ar.qualified &&
          p.wasmQualified === br.qualified &&
          p.parityPass === parity &&
          near(p.maxRootTrajectoryDifferenceM, diff, 1e-12),
        'actual parity comparison',
      )
      return {
        id: s.id,
        deltaVxyMps: vector(s.deltaVxyMps, 2),
        deltaYawRadps: number(s.deltaYawRadps),
        native: ar,
        wasm: br,
        parity,
        rootDifferenceM: diff,
      }
    })
    const nativeQualified = cases.filter((x) => x.native.qualified).length,
      wasmQualified = cases.filter((x) => x.wasm.qualified).length,
      parityPassed = cases.filter((x) => x.parity).length,
      maxRootDifferenceM = Math.max(...cases.map((x) => x.rootDifferenceM))
    expect(
      n.qualified === nativeQualified &&
        w.qualified === wasmQualified &&
        c.nativeQualified === nativeQualified &&
        c.wasmQualified === wasmQualified &&
        c.parityPassed === parityPassed &&
        near(c.maxRootTrajectoryDifferenceM, maxRootDifferenceM, 1e-12),
      'model count reconciliation',
    )
    expect(
      near(n.timing.physicalSeconds, w.timing.physicalSeconds, 1e-7) &&
        near(n.timing.physicalSeconds, 39, 1e-7),
      'physical time',
    )
    return {
      id: spec.id,
      body: spec.body,
      massKg: number(n.modelMassKg),
      physicsDt: number(n.physicsDt),
      controlDt: number(n.controlDt),
      footGroups: number(n.footGroups),
      nativeQualified,
      wasmQualified,
      parityPassed,
      trials: cases.length,
      maxRootDifferenceM,
      timing: {
        nativeTrialWallSeconds: number(n.timing.trialWallSeconds),
        wasmTrialWallSeconds: number(w.timing.trialWallSeconds),
        simulatedSeconds: number(n.timing.physicalSeconds),
      },
      cases,
    }
  })
  const spot = models.find((m) => m.id === 'spot-ppo')!
  expect(
    audit.cases.length === 13 &&
      audit.cases.every(
        (a: any, i: number) =>
          a.id === spot.cases[i].id &&
          a.sameOriginalDecision &&
          a.qualified === spot.cases[i].native.qualified &&
          Boolean(Object.keys(a.nonFootGround).length) === !a.qualified,
      ),
    'Spot repeated geometry audit',
  )
  return {
    seed: cfg.seed,
    sourceCommit: cfg.sourceCommit,
    configSha256: refs[0].sha256,
    releaseEligible: false,
    reports: refs,
    models,
    scope: cfg.scope,
    gate: 'Same predeclared 3s recovery: prepared upright, min height ≥80%, tilt ≤.25rad, final height 90–110%, root speed ≤.08m/s, yaw ≤.15rad/s, foot support fraction ≥.75 and no non-foot floor contact, solver warning or source-bound violation. Independent parity requires same decision and bounded actual root/tilt/height/speed differences.',
    parityCases: models.reduce((a, m) => a + m.parityPassed, 0),
    totalCases: models.reduce((a, m) => a + m.trials, 0),
    audit:
      'Spot’s 7 strict failures are repeated actual unnamed lower-leg mesh contacts (17.5–100ms; deepest signed distance −0.114mm), not falls. Same named-foot gate retained.',
  }
}
