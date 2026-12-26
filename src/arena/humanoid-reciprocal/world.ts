import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import {
  PairedCarryPhase,
  type PairedCarryPlan,
  type AcquisitionResult,
  type PossessionResult,
} from './carry-phase'

export type PassContract = {
  schemaVersion: 1
  kind: string
  modelSha256: string
  sourceCradle: {
    initial: {
      robotQpos: number[]
      robotQvel: number[]
      ctrl: number[]
      ballQpos: number[]
      ballQvel: number[]
    }
  }
  controller: { parameters: number[] }
  physicsTimestep: number
  timeoutSeconds: number
  ballRadiusM: number
  ballMassKg: number
  gravity: number[]
  captureGate: {
    initialDualFraction: number
    minimumFreeFlightS: number
    minimumAirborneTravelM: number
    exclusiveDualHoldS: number
    maxBallSpeedMps: number
    minimumRootHeightM: number
    maximumTiltRad: number
    minimumFootPads: number
    maxActuatorExcessNm: number
  }
}
export type ReciprocalContract = {
  schemaVersion: 1
  kind: string
  modelSha256: string
  firstPassPolicySha256: string
  preparationSeconds: number
  returnSeconds: number
  reverseParameters: number[]
}
export type ThirdContract = {
  schemaVersion: 1
  reciprocalPolicySha256: string
  preparationSeconds: number
  seconds: number
  parameters: number[]
}
export type Scenario = {
  id: string
  label: string
  seed: number
  stress: boolean
  reset: { qpos: number[]; qvel: number[]; ctrl: number[] }
  senderTimingJitterS: number[]
  expectedFirst: boolean
  expectedExchange: boolean
  expectedTriple?: boolean
  expectedAcquisition?: boolean
  expectedCarry?: boolean
}
export type CaseBank = {
  schemaVersion: 1
  modelSha256: string
  firstPassPolicySha256: string
  reciprocalPolicySha256: string
  scenarios: Scenario[]
}
export type ThirdBank = CaseBank & { thirdPolicySha256: string }
export type CarryBank = {
  schemaVersion: 1
  kind: 'paired-acquired-carry-pass-reset-bank'
  modelSha256: string
  firstPassPolicySha256: string
  carryPolicySha256: string
  settleSeconds: number
  spacingOffsetM: number
  scenarios: Scenario[]
}
export type ExchangeMode =
  | 'exchange'
  | 'single'
  | 'no-return-release'
  | 'fixed-return-receiver'
  | 'no-release'
  | 'triple'
  | 'no-third-release'
  | 'fixed-third-receiver'
  | 'carry-pass'
  | 'carry-no-step'
  | 'carry-no-release'
  | 'carry-fixed-receiver'
export const isTripleMode = (mode: ExchangeMode) =>
  mode === 'triple' || mode === 'no-third-release' || mode === 'fixed-third-receiver'
export const isCarryMode = (mode: ExchangeMode) =>
  mode === 'carry-pass' ||
  mode === 'carry-no-step' ||
  mode === 'carry-no-release' ||
  mode === 'carry-fixed-receiver'
type Phase =
  | 'forward'
  | 'preparation'
  | 'return'
  | 'third-preparation'
  | 'third'
  | 'acquisition'
  | 'carry'
  | 'carry-transfer'
  | 'done'
type Contact = {
  named: [Set<number>, Set<number>]
  anatomical: [boolean, boolean]
  floor: boolean
  forbidden: boolean
  force: [number[], number[]]
  pads: [Set<number>, Set<number>]
}
type Diagnostics = {
  height: number[]
  tilt: number[]
  peak: number[][]
  finalForce: number[][]
  pads: number[]
  maxExcess: number
  valid: boolean
}
type PassTracker = {
  sender: 0 | 1
  receiver: 0 | 1
  baseSender: number[]
  baseReceiver: number[]
  swing: number[]
  opened: number[]
  receiverReady: number[]
  receiverCatch: number[]
  duration: number
  openStart: number
  openDuration: number
  catchDuration: number
  receiverStamp: number | null
  lastSender: number | null
  firstReceiver: number | null
  releasePos: number[] | null
  releaseVel: number[] | null
  arrivalPos: number[] | null
  arrivalVel: number[] | null
  holdTicks: number
  senderHold: number
  dualHold: number
  peakDual: number
  floorTicks: number
  forbiddenTicks: number
  senderHands: Set<number>
  receiverHands: Set<number>
  prevClear: boolean
  prevVz: number
  freeAccSum: number
  freeAccCount: number
  diag: Diagnostics
}
export type TransferResult = {
  success: boolean
  valid: boolean
  freeFlightS: number | null
  airborneTravelM: number | null
  horizontalTravelM: number | null
  meanFreeFlightAccelerationMps2: number | null
  exclusiveReceiverDualHoldS: number
  initialSenderDualFraction: number
  floorContactTicks: number
  forbiddenContactTicks: number
  finalBallSpeedMps: number
  finalPads: number[]
  finalPalmForcesN: number[]
  maxRootTiltsRad: number[]
  maxActuatorExcessNm: number
  peakPalmForcesN: number[][]
  lastSenderContactS: number | null
  firstReceiverContactS: number | null
  startTimeS: number
  endTimeS: number
}
export type ExchangeResult = {
  scenario: string
  mode: ExchangeMode
  first?: TransferResult
  acquisition?: AcquisitionResult
  possession?: PossessionResult
  preparation?: {
    bothHolderHandsFraction: number
    anyHolderHandFraction: number
    passed: boolean
  }
  second?: TransferResult
  thirdPreparation?: ExchangeResult['preparation']
  third?: TransferResult
  success: boolean
  valid: boolean
  ballRespawns: 0
  elapsedSeconds: number
}
const check: (ok: unknown, message: string) => asserts ok = (ok, message) => {
  if (!ok) throw new Error('Paired basketball: ' + message)
}
const finite = (x: unknown, n: number): x is number[] =>
  Array.isArray(x) && x.length === n && x.every((v) => typeof v === 'number' && Number.isFinite(v))
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const smooth = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}
const mix = (a: number[], b: number[], f: number) => a.map((x, i) => x + (b[i] - x) * f)
const norm = (a: ArrayLike<number>) => Math.hypot(...Array.from(a))
const vec = (a: ArrayLike<number>, start: number, n: number) => Array.from(a).slice(start, start + n)
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9
const digest = async (bytes: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
const freshDiag = (): Diagnostics => ({
  height: [2, 2],
  tilt: [0, 0],
  peak: [
    [0, 0],
    [0, 0],
  ],
  finalForce: [
    [0, 0],
    [0, 0],
  ],
  pads: [0, 0],
  maxExcess: 0,
  valid: true,
})
export async function verifyExchangeAssets(
  xml: Uint8Array,
  passBytes: Uint8Array,
  reciprocalBytes: Uint8Array,
  bankBytes: Uint8Array,
  thirdBytes?: Uint8Array,
  thirdBankBytes?: Uint8Array,
  carryPlanBytes?: Uint8Array,
  carryBankBytes?: Uint8Array,
) {
  const parse = (v: Uint8Array) => JSON.parse(new TextDecoder().decode(v))
  const pass = parse(passBytes) as PassContract
  const reciprocal = parse(reciprocalBytes) as ReciprocalContract
  const bank = parse(bankBytes) as CaseBank
  const [modelSha, passSha, reciprocalSha] = await Promise.all([
    digest(xml),
    digest(passBytes),
    digest(reciprocalBytes),
  ])
  check(
    pass.schemaVersion === 1 &&
      pass.kind === 'two-free-base-g1-regulation-basketball-close-airborne-pass',
    'first policy identity',
  )
  check(
    reciprocal.schemaVersion === 1 &&
      reciprocal.kind === 'continuous-two-G1-close-reciprocal-basketball-transfer',
    'reciprocal identity',
  )
  check(
    modelSha === pass.modelSha256 &&
      modelSha === reciprocal.modelSha256 &&
      passSha === reciprocal.firstPassPolicySha256,
    'exact paired model/policy checksums',
  )
  check(
    bank.schemaVersion === 1 &&
      bank.modelSha256 === modelSha &&
      bank.firstPassPolicySha256 === passSha &&
      bank.reciprocalPolicySha256 === reciprocalSha,
    'scenario bank matches exact policy',
  )
  check(
    pass.physicsTimestep === 0.002 &&
      pass.timeoutSeconds === 4.8 &&
      reciprocal.preparationSeconds === 0.8 &&
      reciprocal.returnSeconds === 4.8,
    'actual solver timing',
  )
  check(
    pass.ballRadiusM === 0.12 && pass.ballMassKg === 0.62 && pass.gravity.join(',') === '0,0,-9.81',
    'regulation ball gravity',
  )
  const gate = pass.captureGate
  check(
    gate.initialDualFraction === 0.9 &&
      gate.minimumFreeFlightS === 0.02 &&
      gate.minimumAirborneTravelM === 0.02 &&
      gate.exclusiveDualHoldS === 0.5 &&
      gate.maxBallSpeedMps === 0.12 &&
      gate.minimumRootHeightM === 0.72 &&
      gate.maximumTiltRad === 0.15 &&
      gate.minimumFootPads === 6 &&
      gate.maxActuatorExcessNm === 0.000001,
    'unchanged physical outcome thresholds',
  )
  check(
    finite(pass.controller.parameters, 14) && finite(reciprocal.reverseParameters, 14),
    'bounded control parameter shapes',
  )
  check(finite(pass.sourceCradle.initial.ctrl, 29), 'original servo home')
  check(
    Array.isArray(bank.scenarios) &&
      bank.scenarios.length > 0 &&
      bank.scenarios.length <= 60 &&
      bank.scenarios[0].id === 'nominal' &&
      new Set(bank.scenarios.map((s) => s.id)).size === bank.scenarios.length,
    'fixed independent scenario bank',
  )
  for (const s of bank.scenarios)
    check(
      finite(s.reset.qpos, 79) &&
        finite(s.reset.qvel, 76) &&
        finite(s.reset.ctrl, 58) &&
        finite(s.senderTimingJitterS, 2) &&
        Math.abs(s.senderTimingJitterS[0]) <= 0.015 &&
        Math.abs(s.senderTimingJitterS[1]) <= 0.015 &&
        Number.isInteger(s.seed),
      'finite seeded initial state',
    )
  check((thirdBytes === undefined) === (thirdBankBytes === undefined), 'paired optional third assets')
  const third = thirdBytes ? (parse(thirdBytes) as ThirdContract) : undefined
  const thirdBank = thirdBankBytes ? (parse(thirdBankBytes) as ThirdBank) : undefined
  if (third && thirdBank && thirdBytes) {
    check(
      third.schemaVersion === 1 &&
        third.reciprocalPolicySha256 === reciprocalSha &&
        third.preparationSeconds === 0.8 &&
        third.seconds === 4.8 &&
        finite(third.parameters, 14),
      'exact third transfer contract',
    )
    check(
      thirdBank.schemaVersion === 1 &&
        thirdBank.modelSha256 === modelSha &&
        thirdBank.firstPassPolicySha256 === passSha &&
        thirdBank.reciprocalPolicySha256 === reciprocalSha &&
        thirdBank.thirdPolicySha256 === (await digest(thirdBytes)) &&
        Array.isArray(thirdBank.scenarios) &&
        thirdBank.scenarios.length === 41 &&
        thirdBank.scenarios[0].id === 'nominal' &&
        new Set(thirdBank.scenarios.map((s) => s.id)).size === 41,
      'exact independent three-transfer scenario bank',
    )
    for (const s of thirdBank.scenarios)
      check(
        finite(s.reset.qpos, 79) &&
          finite(s.reset.qvel, 76) &&
          finite(s.reset.ctrl, 58) &&
          finite(s.senderTimingJitterS, 2) &&
          s.senderTimingJitterS.every((v) => Math.abs(v) <= 0.015) &&
          Number.isInteger(s.seed) &&
          typeof s.expectedTriple === 'boolean',
        'finite third transfer seeded initial state',
      )
  }
  check(
    (carryPlanBytes === undefined) === (carryBankBytes === undefined),
    'paired optional acquired assets',
  )
  const carryPlan = carryPlanBytes ? (parse(carryPlanBytes) as PairedCarryPlan) : undefined
  const carryBank = carryBankBytes ? (parse(carryBankBytes) as CarryBank) : undefined
  if (carryPlan && carryBank && carryPlanBytes) {
    const l = carryPlan.limits
    check(
      carryPlan.schema === 1 &&
        carryPlan.kind === 'g1-basketball-possession-step-scripted' &&
        carryPlan.modelSha256 === '19d001dad70997e4095a27d204b8276939749a373d5d75292be2c26195d9fbcd' &&
        carryPlan.physicsDt === 0.002 &&
        carryPlan.ballRadiusM === 0.12 &&
        carryPlan.ballMassKg === 0.62 &&
        carryPlan.gravity.join(',') === '0,0,-9.81' &&
        carryPlan.actuatorNames.length === 29 &&
        new Set(carryPlan.actuatorNames).size === 29 &&
        carryPlan.stages.length === 13 &&
        carryPlan.stages.every((s) => Number.isInteger(s.ticks) && s.ticks > 0 && finite(s.target, 29)) &&
        carryPlan.stages.reduce((sum, s) => sum + s.ticks, 0) === 6300,
      'exact bounded possession plan',
    )
    check(
      l.minBallAdvanceM === 0.012 &&
        l.minFootAdvanceM === 0.04 &&
        l.minRootAdvanceM === 0.012 &&
        l.minSupportedSwingS === 0.18 &&
        l.minSwingClearanceM === 0.012 &&
        l.maxBallRelativeHandDriftM === 0.025 &&
        l.maxStanceSlipDuringSwingM === 0.02 &&
        l.maxTiltRad === 0.18 &&
        l.minPelvisM === 0.68 &&
        l.maxFinalRootSpeedMps === 0.01 &&
        l.minBothHandFraction === 0.99,
      'unchanged physical possession thresholds',
    )
    check(
      carryBank.schemaVersion === 1 &&
        carryBank.kind === 'paired-acquired-carry-pass-reset-bank' &&
        carryBank.modelSha256 === modelSha &&
        carryBank.firstPassPolicySha256 === passSha &&
        carryBank.carryPolicySha256 === (await digest(carryPlanBytes)) &&
        carryBank.settleSeconds === 0.6 &&
        Math.abs(carryBank.spacingOffsetM - 0.03696352992941471) < 1e-12 &&
        carryBank.scenarios.length === 41 &&
        carryBank.scenarios[0].id === 'nominal' &&
        new Set(carryBank.scenarios.map((s) => s.id)).size === 41,
      'exact acquired paired bank',
    )
    for (const s of carryBank.scenarios)
      check(
        finite(s.reset.qpos, 79) &&
          finite(s.reset.qvel, 76) &&
          finite(s.reset.ctrl, 58) &&
          finite(s.senderTimingJitterS, 2) &&
          s.senderTimingJitterS.every((v) => Math.abs(v) <= 0.015) &&
          Number.isInteger(s.seed) &&
          s.expectedAcquisition === true &&
          s.expectedCarry === true &&
          s.expectedFirst === true,
        'qualified finite acquired reset',
      )
  }
  return {
    pass,
    reciprocal,
    bank,
    third,
    thirdBank,
    carryPlan,
    carryBank,
    xml: new TextDecoder().decode(xml),
  }
}

export class ReciprocalWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly dt = 0.002
  private force: InstanceType<Engine['DoubleBuffer']>
  private hands: [number[], number[]]
  private wristBodies: [Set<number>, Set<number>]
  private pads: [Set<number>, Set<number>]
  private ball: number
  private floor: number
  private ready: number[]
  private tracker!: PassTracker
  private carryPhase?: PairedCarryPhase
  private prepPrevious: number[] = []
  private prepTarget: number[] = []
  private prepDiag = freshDiag()
  private prepBoth = 0
  private prepAny = 0
  private prepOther = 0
  private phaseTicks = 0
  private phaseStart = 0
  private finishedValue = false
  private first?: TransferResult
  private second?: TransferResult
  private thirdResultValue?: TransferResult
  private thirdPreparation?: ExchangeResult['preparation']
  private preparation?: ExchangeResult['preparation']
  private scenario!: Scenario
  private mode: ExchangeMode = 'exchange'
  phase: Phase = 'forward'
  result?: ExchangeResult
  lastContactCounts = [0, 0]
  lastPads = [0, 0]
  constructor(
    private engine: Engine,
    xml: string,
    readonly pass: PassContract,
    readonly reciprocal: ReciprocalContract,
    readonly bank: CaseBank,
    readonly third?: ThirdContract,
    readonly thirdBank?: ThirdBank,
    readonly carryPlan?: PairedCarryPlan,
    readonly carryBank?: CarryBank,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    this.force = new engine.DoubleBuffer(6)
    const m = this.m
    const geom = (s: string) => engine.mj_name2id(m, 5, s)
    const body = (s: string) => engine.mj_name2id(m, 1, s)
    this.ball = geom('sports_ball')
    this.floor = geom('floor')
    this.hands = ['', 'receiver_'].map((p) =>
      ['left', 'right'].map((s) => geom(p + s + '_rubber_hand_contact')),
    ) as [number[], number[]]
    this.wristBodies = ['', 'receiver_'].map(
      (p) => new Set(['left', 'right'].map((s) => body(p + s + '_wrist_yaw_link'))),
    ) as [Set<number>, Set<number>]
    this.pads = ['', 'receiver_'].map(
      (p) =>
        new Set(['left', 'right'].flatMap((s) => [0, 1, 2, 3].map((i) => geom(p + s + '_contact_' + i)))),
    ) as [Set<number>, Set<number>]
    this.ready = pass.sourceCradle.initial.ctrl.slice()
    try {
      check(
        m.nq === 79 && m.nv === 76 && m.nu === 58 && m.neq === 0 && near(m.opt.timestep, 0.002),
        'two original free-base robots and one free ball',
      )
      check(
        [
          this.ball,
          this.floor,
          ...this.hands.flat(),
          ...this.wristBodies.flatMap((s) => Array.from(s)),
          ...this.pads.flatMap((s) => Array.from(s)),
        ].every((i) => i >= 0),
        'actual hand/body/sole geometry',
      )
      check(
        near(m.geom_size[this.ball * 3], 0.12) &&
          near(m.body_mass[m.geom_bodyid[this.ball]], 0.62) &&
          Array.from(m.opt.gravity).join(',') === '0,0,-9.81',
        'actual ball and gravity',
      )
      for (let i = 0; i < 29; i++) {
        check(
          engine.mj_id2name(m, 19, i + 29) === 'receiver_' + engine.mj_id2name(m, 19, i),
          'receiver original actuator mapping',
        )
        for (const j of [i, i + 29])
          check(
            m.actuator_ctrllimited[j] &&
              m.actuator_forcelimited[j] &&
              m.actuator_gaintype[j] === 0 &&
              m.actuator_biastype[j] === 1,
            'original force-limited position servo',
          )
        check(
          near(m.actuator_ctrlrange[2 * i], m.actuator_ctrlrange[2 * (i + 29)]) &&
            near(m.actuator_ctrlrange[2 * i + 1], m.actuator_ctrlrange[2 * (i + 29) + 1]) &&
            near(m.actuator_forcerange[2 * i], m.actuator_forcerange[2 * (i + 29)]) &&
            near(m.actuator_forcerange[2 * i + 1], m.actuator_forcerange[2 * (i + 29) + 1]),
          'identical original robot limits',
        )
      }
      if (this.carryPlan)
        for (let i = 0; i < 29; i++)
          check(
            engine.mj_id2name(m, 19, i) === this.carryPlan.actuatorNames[i],
            'exact carry actuator mapping',
          )
      this.reset(bank.scenarios[0], 'exchange')
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  get time() {
    return this.d.time
  }
  get phaseTime() {
    return this.phaseTicks * this.dt
  }
  get finished() {
    return this.finishedValue
  }
  get gripSeconds() {
    return this.tracker?.dualHold * this.dt || 0
  }
  get flightSeconds() {
    const t = this.tracker
    if (!t || t.firstReceiver === null || t.lastSender === null) return null
    return t.firstReceiver - t.lastSender
  }
  get firstResult() {
    return this.first
  }
  get secondResult() {
    return this.second
  }
  get thirdResult() {
    return this.thirdResultValue
  }
  get carryTelemetry() {
    return this.carryPhase?.telemetry
  }
  get acquisitionResult() {
    return this.carryPhase?.acquisition
  }
  get possessionResult() {
    return this.carryPhase?.carry
  }
  get prepFraction() {
    return this.phaseTicks > 0 ? this.prepBoth / this.phaseTicks : 0
  }
  private q(v: ArrayLike<number>, start: number, n: number) {
    return vec(v, start, n)
  }
  private assertTarget(values: number[], offset: number) {
    check(finite(values, 29), 'finite servo target')
    for (let i = 0; i < 29; i++)
      check(
        values[i] >= this.m.actuator_ctrlrange[2 * (i + offset)] - 1e-9 &&
          values[i] <= this.m.actuator_ctrlrange[2 * (i + offset) + 1] + 1e-9,
        'position target inside original bounds',
      )
  }
  reset(scenario: Scenario, mode: ExchangeMode) {
    check(
      isCarryMode(mode)
        ? Boolean(
            this.carryPlan &&
            this.carryBank?.scenarios.some((s) => s.id === scenario.id) &&
            scenario.expectedAcquisition &&
            scenario.expectedCarry,
          )
        : (this.bank.scenarios.some((s) => s.id === scenario.id) ||
            this.thirdBank?.scenarios.some((s) => s.id === scenario.id)) &&
            (!isTripleMode(mode) || this.third !== undefined),
      'known verified scenario',
    )
    this.scenario = scenario
    this.mode = mode
    this.phase = isCarryMode(mode) ? 'acquisition' : 'forward'
    this.carryPhase = undefined
    this.phaseTicks = 0
    this.phaseStart = 0
    this.finishedValue = false
    this.first = undefined
    this.second = undefined
    this.thirdResultValue = undefined
    this.thirdPreparation = undefined
    this.preparation = undefined
    this.result = undefined
    this.engine.mj_resetData(this.m, this.d)
    this.d.qpos.set(scenario.reset.qpos)
    this.d.qvel.set(scenario.reset.qvel)
    this.d.ctrl.set(scenario.reset.ctrl)
    this.engine.mj_forward(this.m, this.d)
    this.prepBoth = this.prepAny = this.prepOther = 0
    this.tracker = this.makeTracker(
      0,
      this.pass.controller.parameters,
      this.ready,
      this.ready,
      freshDiag(),
      scenario.senderTimingJitterS,
    )
    if (isCarryMode(mode))
      this.carryPhase = new PairedCarryPhase(
        this.engine,
        this.m,
        this.d,
        this.carryPlan!,
        () => this.contacts(),
        mode === 'carry-no-step',
      )
    const c = this.contacts()
    this.lastContactCounts = c.named.map((s) => s.size)
    this.lastPads = c.pads.map((s) => s.size)
  }
  private makeTracker(
    sender: 0 | 1,
    p: number[],
    baseSender: number[],
    baseReceiver: number[],
    diag: Diagnostics,
    jitter = [0, 0],
  ): PassTracker {
    const [, sp, se, sd, openStart, openRoll, openDuration, rp, re, rr, rw, cp, ce, cdur] = p
    const swing = baseSender.slice(),
      opened = baseSender.slice(),
      receiverReady = baseReceiver.slice(),
      receiverCatch = baseReceiver.slice()
    for (const off of [15, 22]) {
      const sign = off === 15 ? 1 : -1
      swing[off] = sp
      swing[off + 3] = se
      opened[off + 1] = sign * openRoll
      opened[off] = -0.4
      opened[off + 3] = 1
      receiverReady[off] = rp
      receiverReady[off + 3] = re
      receiverReady[off + 1] = sign * rr
      receiverReady[off + 4] = sign * rw
      receiverCatch[off] = cp
      receiverCatch[off + 3] = ce
      receiverCatch[off + 1] = sign * rr
      receiverCatch[off + 4] = sign * rw
    }
    for (const q of [baseSender, swing, opened]) this.assertTarget(q, sender * 29)
    for (const q of [baseReceiver, receiverReady, receiverCatch]) this.assertTarget(q, (1 - sender) * 29)
    return {
      sender,
      receiver: (1 - sender) as 0 | 1,
      baseSender,
      baseReceiver,
      swing,
      opened,
      receiverReady,
      receiverCatch,
      duration: sd + jitter[0],
      openStart: openStart + jitter[1],
      openDuration,
      catchDuration: cdur,
      receiverStamp: null,
      lastSender: null,
      firstReceiver: null,
      releasePos: null,
      releaseVel: null,
      arrivalPos: null,
      arrivalVel: null,
      holdTicks: 0,
      senderHold: 0,
      dualHold: 0,
      peakDual: 0,
      floorTicks: 0,
      forbiddenTicks: 0,
      senderHands: new Set(),
      receiverHands: new Set(),
      prevClear: false,
      prevVz: this.d.qvel[72],
      freeAccSum: 0,
      freeAccCount: 0,
      diag,
    }
  }
  private contacts(): Contact {
    const named: [Set<number>, Set<number>] = [new Set(), new Set()],
      anatomical: [boolean, boolean] = [false, false],
      force: [number[], number[]] = [
        [0, 0],
        [0, 0],
      ],
      pads: [Set<number>, Set<number>] = [new Set(), new Set()]
    let floor = false,
      forbidden = false
    const vector = this.d.contact
    try {
      for (let j = 0; j < this.d.ncon; j++) {
        const ct = vector.get(j)!
        try {
          if (ct.dist > 0) continue
          const a = ct.geom1,
            b = ct.geom2
          if (a === this.floor || b === this.floor) {
            const other = a === this.floor ? b : a
            for (let k = 0; k < 2; k++) if (this.pads[k].has(other)) pads[k].add(other)
          }
          if (a !== this.ball && b !== this.ball) continue
          const other = a === this.ball ? b : a,
            body = this.m.geom_bodyid[other]
          if (other === this.floor) floor = true
          else if (this.wristBodies[0].has(body) || this.wristBodies[1].has(body)) {
            const k = this.wristBodies[0].has(body) ? 0 : 1
            anatomical[k] = true
            const h = this.hands[k].indexOf(other)
            if (h >= 0) {
              named[k].add(h)
              this.engine.mj_contactForce(this.m, this.d, j, this.force)
              force[k][h] = Math.max(force[k][h], this.force.GetView()[0])
            }
          } else forbidden = true
        } finally {
          ct.delete()
        }
      }
    } finally {
      vector.delete()
    }
    this.lastContactCounts = named.map((s) => s.size)
    this.lastPads = pads.map((s) => s.size)
    return { named, anatomical, floor, forbidden, force, pads }
  }
  private updateDiag(diag: Diagnostics, c: Contact) {
    for (let k = 0; k < 2; k++) {
      for (let h = 0; h < 2; h++) diag.peak[k][h] = Math.max(diag.peak[k][h], c.force[k][h])
      const o = 36 * k
      diag.height[k] = Math.min(diag.height[k], this.d.qpos[o + 2])
      diag.tilt[k] = Math.max(
        diag.tilt[k],
        Math.acos(clamp(1 - 2 * (this.d.qpos[o + 4] ** 2 + this.d.qpos[o + 5] ** 2), -1, 1)),
      )
    }
    diag.finalForce = c.force
    diag.pads = c.pads.map((s) => s.size)
    for (let j = 0; j < 58; j++)
      diag.maxExcess = Math.max(
        diag.maxExcess,
        this.d.actuator_force[j] - this.m.actuator_forcerange[2 * j + 1],
        this.m.actuator_forcerange[2 * j] - this.d.actuator_force[j],
      )
    diag.valid =
      diag.valid &&
      Array.from(this.d.qpos as Float64Array).every(Number.isFinite) &&
      Array.from(this.d.qvel as Float64Array).every(Number.isFinite) &&
      Array.from(this.d.actuator_force as Float64Array).every(Number.isFinite)
  }
  private servoPass(t: number) {
    const p = this.tracker,
      s = smooth((t - 0.6) / p.duration),
      r = smooth((t - 1.3) / 1),
      op = smooth((t - p.openStart) / p.openDuration)
    const send = mix(mix(p.baseSender, p.swing, s), p.baseSender, r)
    const noRelease =
      (p.sender === 0 && this.mode === 'no-release') ||
      (p.sender === 1 && this.mode === 'no-return-release') ||
      (this.phase === 'third' && this.mode === 'no-third-release') ||
      (this.phase === 'carry-transfer' && this.mode === 'carry-no-release')
    this.d.ctrl.set(noRelease ? p.baseSender : mix(send, p.opened, op), p.sender * 29)
    const recv =
      p.receiverStamp === null ||
      (p.sender === 1 && this.mode === 'fixed-return-receiver') ||
      (this.phase === 'third' && this.mode === 'fixed-third-receiver') ||
      (this.phase === 'carry-transfer' && this.mode === 'carry-fixed-receiver')
        ? p.receiverReady
        : mix(p.receiverReady, p.receiverCatch, smooth((t - p.receiverStamp) / p.catchDuration))
    this.d.ctrl.set(mix(p.baseReceiver, recv, smooth(t / 0.5)), p.receiver * 29)
  }
  private passTick(t: number) {
    const p = this.tracker
    this.servoPass(t)
    this.engine.mj_step(this.m, this.d)
    const c = this.contacts()
    this.updateDiag(p.diag, c)
    const pos = this.q(this.d.qpos, 72, 3),
      vel = this.q(this.d.qvel, 70, 3),
      s = p.sender,
      r = p.receiver
    p.floorTicks += Number(c.floor)
    p.forbiddenTicks += Number(c.forbidden)
    if (t < 0.6) {
      p.holdTicks++
      p.senderHold += Number(c.named[s].size === 2)
    } else {
      for (const h of c.named[s]) p.senderHands.add(h)
      for (const h of c.named[r]) p.receiverHands.add(h)
      if (c.anatomical[s]) {
        p.lastSender = this.d.time
        p.releasePos = pos.slice()
        p.releaseVel = vel.slice()
      }
      if (c.anatomical[r] && p.firstReceiver === null) {
        p.firstReceiver = this.d.time
        p.arrivalPos = pos.slice()
        p.arrivalVel = vel.slice()
        p.receiverStamp = t
      }
      const clear =
        !c.anatomical[0] &&
        !c.anatomical[1] &&
        !c.floor &&
        !c.forbidden &&
        p.lastSender !== null &&
        p.firstReceiver === null
      if (p.prevClear && clear) {
        p.freeAccSum += (vel[2] - p.prevVz) / this.dt
        p.freeAccCount++
      }
      p.prevClear = clear
      p.dualHold =
        !c.anatomical[s] && c.named[r].size === 2 && p.firstReceiver !== null ? p.dualHold + 1 : 0
      p.peakDual = Math.max(p.peakDual, p.dualHold)
    }
    p.prevVz = vel[2]
    const spacing = this.pass.controller.parameters[0]
    const timeout =
      this.phase === 'third'
        ? this.third!.seconds
        : p.sender === 0
          ? this.pass.timeoutSeconds
          : this.reciprocal.returnSeconds
    this.phaseTicks++
    if (
      !p.diag.valid ||
      Math.min(this.d.qpos[2], this.d.qpos[38]) < 0.65 ||
      pos[2] < 0.14 ||
      Math.abs(pos[1]) > 0.5 ||
      (this.phase === 'third' ? pos[0] > 1.4 : p.sender === 0 ? pos[0] > spacing + 0.4 : pos[0] < -0.4) ||
      this.phaseTicks >= Math.round(timeout / this.dt)
    ) {
      const result = this.transferResult()
      if (this.phase === 'forward' || this.phase === 'carry-transfer') {
        this.first = result
        if (
          result.success &&
          (this.mode === 'exchange' ||
            this.mode === 'no-return-release' ||
            this.mode === 'fixed-return-receiver' ||
            isTripleMode(this.mode))
        )
          this.beginPreparation()
        else this.finish(result.success, result.valid)
      } else if (this.phase === 'return') {
        this.second = result
        if (result.success && isTripleMode(this.mode)) this.beginPreparation(true)
        else this.finish(result.success, result.valid)
      } else {
        this.thirdResultValue = result
        this.finish(result.success, result.valid)
      }
    }
  }
  private transferResult(): TransferResult {
    const p = this.tracker,
      g = this.pass.captureGate,
      diag = p.diag,
      sign = p.sender === 0 ? 1 : -1
    const warnings = this.d.warning
    for (let i = 0; i < warnings.size(); i++) {
      const w = warnings.get(i)!
      if (w.number) diag.valid = false
      w.delete()
    }
    const gap = p.firstReceiver === null || p.lastSender === null ? null : p.firstReceiver - p.lastSender
    const travel =
      p.releasePos === null || p.arrivalPos === null
        ? null
        : norm(p.arrivalPos.map((x, i) => x - p.releasePos![i]))
    const horizontal =
      p.releasePos === null || p.arrivalPos === null ? null : sign * (p.arrivalPos[0] - p.releasePos[0])
    const acc = p.freeAccCount ? p.freeAccSum / p.freeAccCount : null,
      hold = p.dualHold * this.dt,
      speed = norm(this.q(this.d.qvel, 70, 3))
    const rootSpeeds = [0, 1].map((k) => norm(this.q(this.d.qvel, 35 * k, 6)))
    const senderFraction = p.senderHold / Math.max(p.holdTicks, 1)
    const success = Boolean(
      diag.valid &&
      senderFraction >= g.initialDualFraction &&
      p.senderHands.size === 2 &&
      p.receiverHands.size === 2 &&
      gap !== null &&
      gap >= g.minimumFreeFlightS &&
      travel !== null &&
      travel >= g.minimumAirborneTravelM &&
      horizontal !== null &&
      horizontal >= 0.015 &&
      p.releaseVel !== null &&
      sign * p.releaseVel[0] > 0.03 &&
      p.floorTicks === 0 &&
      p.forbiddenTicks === 0 &&
      acc !== null &&
      Math.abs(acc + 9.81) < 0.05 &&
      hold >= g.exclusiveDualHoldS &&
      speed <= g.maxBallSpeedMps &&
      diag.finalForce[p.receiver].every((f) => f > 0.05) &&
      Math.min(...diag.height) >= g.minimumRootHeightM &&
      Math.max(...diag.tilt) <= g.maximumTiltRad &&
      Math.min(...diag.pads) >= g.minimumFootPads &&
      diag.maxExcess <= g.maxActuatorExcessNm &&
      Math.max(...rootSpeeds) < 0.1,
    )
    return {
      success,
      valid: diag.valid,
      freeFlightS: gap,
      airborneTravelM: travel,
      horizontalTravelM: horizontal,
      meanFreeFlightAccelerationMps2: acc,
      exclusiveReceiverDualHoldS: hold,
      initialSenderDualFraction: senderFraction,
      floorContactTicks: p.floorTicks,
      forbiddenContactTicks: p.forbiddenTicks,
      finalBallSpeedMps: speed,
      finalPads: diag.pads.slice(),
      finalPalmForcesN: diag.finalForce[p.receiver].slice(),
      maxRootTiltsRad: diag.tilt.slice(),
      maxActuatorExcessNm: diag.maxExcess,
      peakPalmForcesN: diag.peak.map((a) => a.slice()),
      lastSenderContactS: p.lastSender,
      firstReceiverContactS: p.firstReceiver,
      startTimeS: this.phaseStart,
      endTimeS: this.d.time,
    }
  }
  private beginPreparation(third = false) {
    this.phase = third ? 'third-preparation' : 'preparation'
    this.phaseTicks = 0
    this.phaseStart = this.d.time
    this.prepPrevious = Array.from(this.d.ctrl as Float64Array)
    const a = this.ready.slice(),
      b = this.ready.slice(),
      p = this.pass.controller.parameters
    for (const off of [15, 22]) {
      const sign = off === 15 ? 1 : -1
      a[off] = p[7]
      a[off + 3] = p[8]
      a[off + 1] = sign * p[9]
      a[off + 4] = sign * p[10]
    }
    this.assertTarget(a, 0)
    this.assertTarget(b, 29)
    this.prepTarget = third ? [...b, ...a] : [...a, ...b]
    this.prepDiag = freshDiag()
    this.prepBoth = this.prepAny = this.prepOther = 0
  }
  private preparationTick() {
    const third = this.phase === 'third-preparation'
    const holder = third ? 0 : 1
    const seconds = third ? this.third!.preparationSeconds : this.reciprocal.preparationSeconds
    const ticks = Math.round(seconds / this.dt)
    this.d.ctrl.set(
      mix(this.prepPrevious, this.prepTarget, smooth(((this.phaseTicks + 1) * this.dt) / seconds)),
    )
    this.engine.mj_step(this.m, this.d)
    const c = this.contacts()
    this.updateDiag(this.prepDiag, c)
    this.prepBoth += Number(c.named[holder].size === 2)
    this.prepAny += Number(c.named[holder].size > 0)
    this.prepOther += Number(c.anatomical[1 - holder] || c.floor || c.forbidden)
    this.phaseTicks++
    if (this.phaseTicks >= ticks) {
      const ok =
        this.prepBoth / ticks >= 0.7 &&
        this.prepAny / ticks >= 0.95 &&
        this.prepOther === 0 &&
        this.prepDiag.valid
      const preparation = {
        bothHolderHandsFraction: this.prepBoth / ticks,
        anyHolderHandFraction: this.prepAny / ticks,
        passed: ok,
      }
      if (third) this.thirdPreparation = preparation
      else this.preparation = preparation
      if (!ok) {
        this.finish(false, this.prepDiag.valid)
        return
      }
      // No reset: exact same mjData now takes the role-swapped servo controller.
      this.phase = third ? 'third' : 'return'
      this.phaseTicks = 0
      this.phaseStart = this.d.time
      this.tracker = this.makeTracker(
        holder as 0 | 1,
        third ? this.third!.parameters : this.reciprocal.reverseParameters,
        this.prepTarget.slice(holder * 29, holder * 29 + 29),
        this.prepTarget.slice((1 - holder) * 29, (1 - holder) * 29 + 29),
        this.prepDiag,
      )
    }
  }
  step() {
    if (this.finishedValue) return
    if (this.phase === 'acquisition' || this.phase === 'carry') {
      const tracker = this.carryPhase!
      tracker.step()
      if (tracker.finished) {
        if (!tracker.success) {
          this.finish(false, tracker.valid)
          return
        }
        // The same physically acquired and carried MjData continues into the
        // existing free-flight/capture servo tracker. Never reset or write state.
        this.phase = 'carry-transfer'
        this.phaseTicks = 0
        this.phaseStart = this.d.time
        this.tracker = this.makeTracker(
          0,
          this.pass.controller.parameters,
          Array.from(this.d.ctrl.slice(0, 29)),
          Array.from(this.d.ctrl.slice(29)),
          freshDiag(),
          this.scenario.senderTimingJitterS,
        )
      } else {
        this.phase = tracker.phase === 'acquisition' ? 'acquisition' : 'carry'
        this.phaseTicks++
      }
    } else if (this.phase === 'preparation' || this.phase === 'third-preparation') this.preparationTick()
    else if (
      this.phase === 'forward' ||
      this.phase === 'return' ||
      this.phase === 'third' ||
      this.phase === 'carry-transfer'
    )
      this.passTick(this.phaseTicks * this.dt)
  }
  private finish(success: boolean, valid: boolean) {
    check(this.first || isCarryMode(this.mode), 'first physical outcome measured')
    this.finishedValue = true
    this.phase = 'done'
    this.result = {
      scenario: this.scenario.id,
      mode: this.mode,
      first: this.first,
      acquisition: this.carryPhase?.acquisition,
      possession: this.carryPhase?.carry,
      preparation: this.preparation,
      second: this.second,
      thirdPreparation: this.thirdPreparation,
      third: this.thirdResultValue,
      success,
      valid,
      ballRespawns: 0,
      elapsedSeconds: this.d.time,
    }
  }
  dispose() {
    this.force.delete()
    this.d.delete()
    this.m.delete()
  }
}
