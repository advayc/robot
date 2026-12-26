import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import type { CarryPlan } from '../humanoid-carry/world'

export type PairedCarryPlan = CarryPlan & {
  limits: {
    minBallAdvanceM: number
    minFootAdvanceM: number
    minRootAdvanceM: number
    minSupportedSwingS: number
    minSwingClearanceM: number
    maxBallRelativeHandDriftM: number
    maxStanceSlipDuringSwingM: number
    maxTiltRad: number
    minPelvisM: number
    maxFinalRootSpeedMps: number
    minBothHandFraction: number
  }
}
type Contact = {
  named: [Set<number>, Set<number>]
  anatomical: [boolean, boolean]
  floor: boolean
  forbidden: boolean
  force: [number[], number[]]
  pads: [Set<number>, Set<number>]
}
export type AcquisitionResult = {
  success: boolean
  actualSeconds: number
  bilateralLoadedGroundedFractionLast200ms: number
  finalPalmForcesN: number[]
  finalPads: number[]
  finalBallSpeedMps: number
  finalRootSpeedsMps: number[]
  floorTicks: number
  forbiddenTicks: number
  receiverContactTicks: number
  maxActuatorExcessNm: number
  minRootHeightM: number
  maxRootTiltRad: number
}
export type PossessionResult = {
  success: boolean
  ticks: number
  ballAdvanceM: number
  rootAdvanceM: number
  swingFootAdvanceM: number
  maxSwingClearanceM: number
  supportedSwingS: number
  maxStanceSlipM: number
  maxBallRelativeDriftM: number
  bothHandsFraction: number
  anyHandFraction: number
  floorTicks: number
  forbiddenTicks: number
  receiverContactTicks: number
  maxRootTiltRad: number[]
  minRootHeightM: number[]
  maxActuatorExcessNm: number
  finalPads: number[]
  finalRootSpeedMps: number
  elapsedSeconds: number
}
const dt = 0.002
const dist = (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i]))
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const norm = (x: ArrayLike<number>) => Math.hypot(...Array.from(x))
const slice = (x: ArrayLike<number>, a: number, b: number) => Array.from(x).slice(a, b)
const check = (ok: unknown, message: string) => {
  if (!ok) throw new Error('Paired possession: ' + message)
}
/** Actual setup and carry phases on an already initialized, free paired world.
 * This tracker only writes original actuator ctrl. It never resets, forwards,
 * writes qpos/qvel, or replaces the ball. The parent continues that same MjData.
 */
export class PairedCarryPhase {
  phase: 'acquisition' | 'carry' | 'done' = 'acquisition'
  finished = false
  valid = true
  success = false
  acquisition?: AcquisitionResult
  carry?: PossessionResult
  private initialCtrl: number[]
  private receiverCtrl: number[]
  private feet: number[]
  private wrists: number[]
  private footPads: Set<number>[]
  private previous: number[]
  private rootStart: number[] = []
  private ballStart: number[] = []
  private feetStart: number[][] = []
  private relativeStart: number[] = []
  private settleTicks = 0
  private qualified = 0
  private ticks = 0
  private stage = 0
  private stageTick = 0
  private both = 0
  private any = 0
  private gap = 0
  private liftStreak = 0
  private longest = 0
  private maxDrift = 0
  private maxLift = 0
  private maxSlip = 0
  private floorTicks = 0
  private forbiddenTicks = 0
  private receiverContactTicks = 0
  private height = [2, 2]
  private tilt = [0, 0]
  private maxExcess = 0
  private peakForceFraction = 0
  telemetry = {
    stage: 'acquiring cradle',
    ballAdvanceM: 0,
    rootAdvanceM: 0,
    swingFootAdvanceM: 0,
    supportedSwingS: 0,
    maxSwingClearanceM: 0,
    bothHandsFraction: 0,
    minPalmForceN: 0,
    maxBallRelativeDriftM: 0,
  }
  constructor(
    private engine: Engine,
    private m: MjModel,
    private d: MjData,
    private plan: PairedCarryPlan,
    private contact: () => Contact,
    private noStep: boolean,
  ) {
    check(
      m.nq === 79 && m.nv === 76 && m.nu === 58 && m.neq === 0 && Math.abs(m.opt.timestep - dt) < 1e-12,
      'free paired model',
    )
    this.initialCtrl = slice(d.ctrl, 0, 29)
    this.receiverCtrl = slice(d.ctrl, 29, 58)
    this.previous = this.initialCtrl.slice()
    this.feet = ['left', 'right'].map((s) => engine.mj_name2id(m, 1, s + '_ankle_roll_link'))
    this.wrists = ['left', 'right'].map((s) => engine.mj_name2id(m, 1, s + '_wrist_yaw_link'))
    this.footPads = ['left', 'right'].map(
      (s) => new Set([0, 1, 2, 3].map((i) => engine.mj_name2id(m, 5, s + '_contact_' + i))),
    )
    check(
      [...this.feet, ...this.wrists, ...this.footPads.flatMap((s) => [...s])].every((x) => x >= 0),
      'actual feet and wrists',
    )
    for (const q of [this.initialCtrl, ...plan.stages.map((s) => s.target)])
      check(
        q.every(
          (v, i) =>
            v >= m.actuator_ctrlrange[2 * i] - 1e-9 && v <= m.actuator_ctrlrange[2 * i + 1] + 1e-9,
        ),
        'original control bounds',
      )
  }
  private position(b: number) {
    return slice(this.d.xpos, 3 * b, 3 * b + 3)
  }
  private relative() {
    const a = this.position(this.wrists[0]),
      b = this.position(this.wrists[1])
    return slice(this.d.qpos, 72, 75).map((v, i) => v - (a[i] + b[i]) / 2)
  }
  private diagnostics(c: Contact) {
    for (let k = 0; k < 2; k++) {
      const off = 36 * k
      this.height[k] = Math.min(this.height[k], this.d.qpos[off + 2])
      this.tilt[k] = Math.max(
        this.tilt[k],
        Math.acos(clamp(1 - 2 * (this.d.qpos[off + 4] ** 2 + this.d.qpos[off + 5] ** 2), -1, 1)),
      )
    }
    for (let k = 0; k < 58; k++) {
      const force = this.d.actuator_force[k],
        lo = this.m.actuator_forcerange[2 * k],
        hi = this.m.actuator_forcerange[2 * k + 1]
      this.maxExcess = Math.max(this.maxExcess, force - hi, lo - force)
      this.peakForceFraction = Math.max(
        this.peakForceFraction,
        Math.abs(force) / Math.max(Math.abs(lo), Math.abs(hi)),
      )
    }
    this.valid =
      this.valid &&
      Array.from(this.d.qpos).every(Number.isFinite) &&
      Array.from(this.d.qvel).every(Number.isFinite) &&
      Array.from(this.d.actuator_force).every(Number.isFinite)
    this.floorTicks += Number(c.floor)
    this.forbiddenTicks += Number(c.forbidden)
    this.receiverContactTicks += Number(c.anatomical[1])
    this.telemetry.minPalmForceN = Math.min(...c.force[0])
  }
  private checkWarnings() {
    const warnings = this.d.warning
    for (let k = 0; k < warnings.size(); k++) {
      const w = warnings.get(k)!
      if (w.number) this.valid = false
      w.delete()
    }
  }
  private envelope(c: Contact) {
    return (
      this.valid &&
      !this.floorTicks &&
      !this.forbiddenTicks &&
      !this.receiverContactTicks &&
      Math.min(...this.height) > this.plan.limits.minPelvisM &&
      Math.max(...this.tilt) < this.plan.limits.maxTiltRad &&
      this.maxExcess <= 1e-6 &&
      c.pads.every((s) => s.size > 0)
    )
  }
  private acquire() {
    this.d.ctrl.set(this.initialCtrl, 0)
    this.d.ctrl.set(this.receiverCtrl, 29)
    this.engine.mj_step(this.m, this.d)
    this.settleTicks++
    const c = this.contact()
    this.diagnostics(c)
    if (this.settleTicks > 200)
      this.qualified += Number(
        c.named[0].size === 2 && c.force[0].every((f) => f > 0.05) && c.pads.every((s) => s.size === 8),
      )
    const envelope = this.envelope(c)
    if (!envelope || this.settleTicks === 300) {
      this.checkWarnings()
      const rootSpeeds = [0, 1].map((k) => norm(slice(this.d.qvel, 35 * k, 35 * k + 6))),
        ballSpeed = norm(slice(this.d.qvel, 70, 73))
      const ok = Boolean(
        envelope &&
        this.valid &&
        this.settleTicks === 300 &&
        this.qualified / 100 >= 0.99 &&
        c.named[0].size === 2 &&
        c.force[0].every((f) => f > 0.05) &&
        c.pads.every((s) => s.size === 8) &&
        ballSpeed < 0.02 &&
        Math.max(...rootSpeeds) < 0.02,
      )
      this.acquisition = {
        success: ok,
        actualSeconds: this.d.time,
        bilateralLoadedGroundedFractionLast200ms: this.qualified / 100,
        finalPalmForcesN: c.force[0].slice(),
        finalPads: c.pads.map((s) => s.size),
        finalBallSpeedMps: ballSpeed,
        finalRootSpeedsMps: rootSpeeds,
        floorTicks: this.floorTicks,
        forbiddenTicks: this.forbiddenTicks,
        receiverContactTicks: this.receiverContactTicks,
        maxActuatorExcessNm: this.maxExcess,
        minRootHeightM: Math.min(...this.height),
        maxRootTiltRad: Math.max(...this.tilt),
      }
      if (!ok) {
        this.finished = true
        this.phase = 'done'
        this.success = false
        return
      }
      // Observe the physically acquired state as the carry reference. No state write.
      this.rootStart = slice(this.d.qpos, 0, 3)
      this.ballStart = slice(this.d.qpos, 72, 75)
      this.feetStart = this.feet.map((b) => this.position(b))
      this.relativeStart = this.relative()
      this.phase = 'carry'
      this.height = [2, 2]
      this.tilt = [0, 0]
      this.maxExcess =
        this.peakForceFraction =
        this.floorTicks =
        this.forbiddenTicks =
        this.receiverContactTicks =
          0
    }
  }
  private carryTick() {
    const stage = this.plan.stages[this.stage],
      target = this.noStep ? this.initialCtrl : stage.target
    const t = ++this.stageTick / stage.ticks,
      f = 6 * t ** 5 - 15 * t ** 4 + 10 * t ** 3
    this.d.ctrl.set(
      this.previous.map((v, i) => v + (target[i] - v) * f),
      0,
    )
    this.d.ctrl.set(this.receiverCtrl, 29)
    this.engine.mj_step(this.m, this.d)
    this.ticks++
    const c = this.contact()
    this.diagnostics(c)
    this.both += Number(c.named[0].size === 2)
    this.any += Number(c.named[0].size > 0)
    this.gap = c.named[0].size === 0 ? this.gap + 1 : 0
    this.maxDrift = Math.max(this.maxDrift, dist(this.relative(), this.relativeStart))
    let stanceOk = true
    if (stage.stage.startsWith('swing')) {
      const stance = [...c.pads[0]].some((g) => this.footPads[0].has(g)),
        swing = [...c.pads[0]].some((g) => this.footPads[1].has(g))
      const clearance = Math.min(
        ...[...this.footPads[1]].map((g) => this.d.geom_xpos[3 * g + 2] - this.m.geom_size[3 * g]),
      )
      this.maxLift = Math.max(this.maxLift, clearance)
      this.maxSlip = Math.max(
        this.maxSlip,
        dist(this.position(this.feet[0]).slice(0, 2), this.feetStart[0].slice(0, 2)),
      )
      this.liftStreak = stance && !swing && clearance > 0.004 ? this.liftStreak + 1 : 0
      this.longest = Math.max(this.longest, this.liftStreak)
      stanceOk = stance && this.maxSlip < this.plan.limits.maxStanceSlipDuringSwingM
    }
    const ballAdvance = this.d.qpos[72] - this.ballStart[0],
      rootAdvance = this.d.qpos[0] - this.rootStart[0],
      footAdvance = this.position(this.feet[1])[0] - this.feetStart[1][0],
      rootSpeed = norm(slice(this.d.qvel, 0, 3))
    this.telemetry = {
      stage: stage.stage,
      ballAdvanceM: ballAdvance,
      rootAdvanceM: rootAdvance,
      swingFootAdvanceM: footAdvance,
      supportedSwingS: this.longest * dt,
      maxSwingClearanceM: this.maxLift,
      bothHandsFraction: this.both / this.ticks,
      minPalmForceN: Math.min(...c.force[0]),
      maxBallRelativeDriftM: this.maxDrift,
    }
    const l = this.plan.limits,
      envelope =
        stanceOk &&
        this.envelope(c) &&
        this.maxDrift < l.maxBallRelativeHandDriftM &&
        this.gap <= 3 &&
        this.peakForceFraction <= 1.000001
    if (!envelope || this.ticks === 6300) {
      this.checkWarnings()
      const ok = Boolean(
        envelope &&
        this.valid &&
        this.ticks === 6300 &&
        c.pads.every((s) => s.size === 8) &&
        c.named[0].size === 2 &&
        ballAdvance > l.minBallAdvanceM &&
        rootAdvance > l.minRootAdvanceM &&
        footAdvance > l.minFootAdvanceM &&
        this.maxLift > l.minSwingClearanceM &&
        this.longest * dt > l.minSupportedSwingS &&
        this.both / this.ticks >= l.minBothHandFraction &&
        this.any === this.ticks &&
        rootSpeed < l.maxFinalRootSpeedMps,
      )
      this.carry = {
        success: ok,
        ticks: this.ticks,
        ballAdvanceM: ballAdvance,
        rootAdvanceM: rootAdvance,
        swingFootAdvanceM: footAdvance,
        maxSwingClearanceM: this.maxLift,
        supportedSwingS: this.longest * dt,
        maxStanceSlipM: this.maxSlip,
        maxBallRelativeDriftM: this.maxDrift,
        bothHandsFraction: this.both / this.ticks,
        anyHandFraction: this.any / this.ticks,
        floorTicks: this.floorTicks,
        forbiddenTicks: this.forbiddenTicks,
        receiverContactTicks: this.receiverContactTicks,
        maxRootTiltRad: this.tilt.slice(),
        minRootHeightM: this.height.slice(),
        maxActuatorExcessNm: this.maxExcess,
        finalPads: c.pads.map((s) => s.size),
        finalRootSpeedMps: rootSpeed,
        elapsedSeconds: this.d.time,
      }
      this.finished = true
      this.success = ok
      this.phase = 'done'
      return
    }
    if (this.stageTick === stage.ticks) {
      this.previous = target.slice()
      this.stageTick = 0
      this.stage++
    }
  }
  step() {
    if (this.finished) return
    if (this.phase === 'acquisition') this.acquire()
    else if (this.phase === 'carry') this.carryTick()
  }
}
