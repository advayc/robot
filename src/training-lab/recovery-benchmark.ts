import type { ReportRef } from './research'

export type RecoveryRun = {
  qualified: boolean
  failed: string[]
  minHeightRatio: number
  peakTiltRad: number
  finalRootSpeedMps: number
  finalSupportFraction: number
  windowSupportFraction: number
  rootDisplacementM: number[]
  simulatedSeconds: number
  trace: { t: number; rootM: number[] }[]
}
export type RecoveryCase = {
  id: string
  deltaVxyMps: number[]
  deltaYawRadps: number
  native: RecoveryRun
  wasm: RecoveryRun
  parity: boolean
  rootDifferenceM: number
}
export type RecoveryModel = {
  id: string
  body: string
  massKg: number
  physicsDt: number
  controlDt: number
  footGroups: number
  nativeQualified: number
  wasmQualified: number
  parityPassed: number
  trials: number
  maxRootDifferenceM: number
  timing: { nativeTrialWallSeconds: number; wasmTrialWallSeconds: number; simulatedSeconds: number }
  cases: RecoveryCase[]
}
export type RecoveryBenchmark = {
  seed: number
  sourceCommit: string
  configSha256: string
  releaseEligible: false
  reports: ReportRef[]
  models: RecoveryModel[]
  scope: string
  gate: string
  parityCases: number
  totalCases: number
  audit: string
}

export const recoveryReportRefs: readonly ReportRef[] = [
  {
    path: 'reports/embodiment-benchmark/config.json',
    sha256: 'c256df2d3df1ee70f4e57b95ed68de40b46d02e0d15fbdba533f9552c322a38f',
    bytes: 6674,
    role: 'Frozen scenario bank and exact source model contracts',
  },
  {
    path: 'reports/embodiment-benchmark/native.json',
    sha256: '619a21b88776612eaab3c5b1bfa9b947194fe2ae13800b0103d7649fedf47dd4',
    bytes: 572647,
    role: 'Actual native CPU full physical trajectories',
  },
  {
    path: 'reports/embodiment-benchmark/wasm.json',
    sha256: '383a853e31a73f83316963cbe8dced56ee6c061558044d51a15284d01e65c5c9',
    bytes: 569314,
    role: 'Actual independent MuJoCo and ONNX WASM CPU trajectories',
  },
  {
    path: 'reports/embodiment-benchmark/comparison.json',
    sha256: '8a4cff75ca24d2d64f5550c2201ee4f844fbe26b492d4517fc68b6ebd2b059b0',
    bytes: 36418,
    role: 'Exact native/WASM per-case parity comparison',
  },
  {
    path: 'reports/embodiment-benchmark/spot-floor-audit.json',
    sha256: '8e6ab3bd9ce57a71bc7c7ec63ec863e683235e8d0b47581443a44964f172ed6e',
    bytes: 3969,
    role: 'Actual repeated Spot geometry-contact audit',
  },
]

export function recoveryDossier(
  benchmark: RecoveryBenchmark,
  model: RecoveryModel,
  selected: RecoveryCase,
) {
  if (
    benchmark.releaseEligible !== false ||
    !benchmark.models.includes(model) ||
    !model.cases.includes(selected)
  )
    throw Error('Choose a recorded benchmark case.')
  return {
    schemaVersion: 1,
    kind: 'recorded-physical-recovery-benchmark-dossier',
    releaseEligible: false,
    sourceCommit: benchmark.sourceCommit,
    configSha256: benchmark.configSha256,
    seed: benchmark.seed,
    scope: benchmark.scope,
    gate: benchmark.gate,
    reports: benchmark.reports,
    model: {
      id: model.id,
      body: model.body,
      massKg: model.massKg,
      physicsDt: model.physicsDt,
      controlDt: model.controlDt,
      footGroups: model.footGroups,
      nativeQualified: model.nativeQualified,
      wasmQualified: model.wasmQualified,
      trials: model.trials,
      parityPassed: model.parityPassed,
      timing: model.timing,
    },
    selected,
    notice:
      'Recorded benchmark evidence, not an actuator command, new training run or release decision. Same velocity is not equal impulse or body-scale difficulty.',
  }
}
