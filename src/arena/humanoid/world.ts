import type { MjModel, MjData } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import { crossing, smoothstep, tilt, type Vec3 } from './scoring'
import { cradle, setShot } from './set-shot'

export type ShotStyle = 'set' | 'arc' | 'lift' | 'trained'

type Initial = { qpos: number[]; qvel: number[]; ctrl: number[]; qaccWarmstart?: number[] }
type Controller = {
  holdSeconds: number
  swingSeconds: number
  recoveryStartSeconds: number
  recoverySeconds: number
  swingCtrl: number[]
  recoveryCtrl: number[]
  interpolation: 'cubic-smoothstep'
  ankleFeedback: null
}
type ScoreGate = {
  hoopCenter: Vec3
  clearanceRadius: number
  minReleasedSeconds: number
  requireBothHands: true
}
type Upright = { minRootHeight: number; maxRootTilt: number; maxRootSpeed: number; minFootPads: number }
export type ShotContract = {
  schemaVersion: 1
  kind: 'g1-basketball-scripted-layup'
  modelSha256: string
  timestep: number
  initial: Initial
  controller: Controller
  timeoutSeconds: number
  scoreGate: ScoreGate
  upright: Upright
  scope: string
}
type TrainedContract = Pick<
  ShotContract,
  'initial' | 'timestep' | 'scoreGate' | 'upright' | 'timeoutSeconds'
> & {
  controller: {
    holdSeconds: number
    drive(ctrl: Float64Array, t: number, data: MjData): void
  }
}
const finite = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x))
const between = (v: number, a: number, b: number) => Number.isFinite(v) && v >= a && v <= b
const near = (a: number, b: number) => Math.abs(a - b) < 1e-7

/** Exact shipped XML + bounded controller and score contract, not a substitute
 * analytic ball trajectory or pose animation. */
export async function verifyShotContract(raw: unknown, xml: Uint8Array): Promise<ShotContract> {
  if (!raw || typeof raw !== 'object') throw new Error('Missing humanoid sports contract.')
  const p = raw as ShotContract,
    c = p.controller,
    a = p.initial,
    g = p.scoreGate,
    u = p.upright
  const bytes = await crypto.subtle.digest('SHA-256', new Uint8Array(xml).buffer)
  const digest = Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
  if (
    p.schemaVersion !== 1 ||
    p.kind !== 'g1-basketball-scripted-layup' ||
    p.modelSha256 !== digest ||
    !near(p.timestep, 0.002) ||
    !between(p.timeoutSeconds, 0.5, 8) ||
    !a ||
    !finite(a.qpos, 43) ||
    !finite(a.qvel, 41) ||
    !finite(a.ctrl, 29) ||
    (a.qaccWarmstart !== undefined && !finite(a.qaccWarmstart, 41)) ||
    !c ||
    c.interpolation !== 'cubic-smoothstep' ||
    c.ankleFeedback !== null ||
    !between(c.holdSeconds, 0, 3) ||
    !between(c.swingSeconds, 0.05, 2) ||
    !between(c.recoveryStartSeconds, c.holdSeconds, p.timeoutSeconds) ||
    !between(c.recoverySeconds, 0.1, 4) ||
    !finite(c.swingCtrl, 29) ||
    !finite(c.recoveryCtrl, 29) ||
    !g ||
    !finite(g.hoopCenter, 3) ||
    !between(g.clearanceRadius, 0.05, 0.2) ||
    !between(g.minReleasedSeconds, 0.005, 0.2) ||
    g.requireBothHands !== true ||
    !u ||
    !between(u.minRootHeight, 0.3, 1.2) ||
    !between(u.maxRootTilt, 0.01, 0.6) ||
    !between(u.maxRootSpeed, 0.01, 0.8) ||
    !between(u.minFootPads, 1, 8) ||
    !Number.isInteger(u.minFootPads) ||
    typeof p.scope !== 'string'
  )
    throw new Error('Controller is not compatible with the exact G1 sports world.')
  return p
}

/** A single physical shot from an initialized cradle. Robot and ball state is
 * set only on reset: during play, only original force-limited servo targets
 * change; MuJoCo determines the base stance, contacts and free ball dynamics. */
export class HumanoidShotWorld {
  readonly m: MjModel
  readonly d: MjData
  private leftId: number
  private rightId: number
  private ballId: number
  private floorId: number
  private padIds: Set<number>
  private finalPads = new Set<number>()
  private holdSteps = 0
  private holdBoth = 0
  private fell = false
  private releaseGap: number | null = null
  private crossingTime: number | null = null
  private steps = 0
  private prior: Vec3 = [0, 0, 0]
  private left = false
  private right = false
  private style: ShotStyle = 'lift'
  private touchingLeft = false
  private touchingRight = false
  private lastContact = -Infinity
  private measuredCrossing: number | null = null
  private made = false
  private maxTilt = 0
  private minHeight = Infinity
  private maxBallHeight = 0
  private releaseHeight: number | null = null
  constructor(
    private engine: Engine,
    xml: string,
    private contract: ShotContract | TrainedContract,
  ) {
    const trained = 'drive' in contract.controller
    this.style = trained ? 'trained' : 'lift'
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const m = this.m
    try {
      this.ballId = engine.mj_name2id(m, 5, 'sports_ball')
      this.leftId = engine.mj_name2id(m, 5, 'left_rubber_hand_contact')
      this.rightId = engine.mj_name2id(m, 5, 'right_rubber_hand_contact')
      this.floorId = engine.mj_name2id(m, 5, 'floor')
      this.padIds = new Set(
        ['left', 'right'].flatMap((side) =>
          Array.from({ length: 4 }, (_, i) => engine.mj_name2id(m, 5, side + '_contact_' + i)),
        ),
      )
      const hoop = engine.mj_name2id(m, 1, 'sports_hoop')
      const free = engine.mj_name2id(m, 3, 'sports_ball_free')
      if (
        m.nq !== 43 ||
        m.nv !== 41 ||
        m.nu !== 29 ||
        !near(m.opt.timestep, contract.timestep) ||
        this.ballId < 0 ||
        this.leftId < 0 ||
        this.rightId < 0 ||
        this.floorId < 0 ||
        this.padIds.has(-1) ||
        this.padIds.size !== 8 ||
        hoop < 0 ||
        free < 0 ||
        m.jnt_qposadr[free] !== 36 ||
        m.jnt_dofadr[free] !== 35 ||
        !near(m.geom_size[this.ballId * 3], trained ? 0.12 : 0.1) ||
        (trained && !near(m.body_mass[m.geom_bodyid[this.ballId]], 0.62)) ||
        !near(m.geom_size[engine.mj_name2id(m, 5, 'rim_0') * 3], 0.012)
      )
        throw new Error(
          'Humanoid sports model does not match its controller dimensions, hands, ball or rim.',
        )
      const c = contract.controller
      const targets =
        'drive' in c ? [contract.initial.ctrl] : [contract.initial.ctrl, c.swingCtrl, c.recoveryCtrl]
      for (let i = 0; i < 29; i++) {
        if (!m.actuator_ctrllimited[i] || !m.actuator_forcelimited[i])
          throw new Error('Missing original physical servo limits.')
        for (const target of targets)
          if (!between(target[i], m.actuator_ctrlrange[2 * i], m.actuator_ctrlrange[2 * i + 1]))
            throw new Error('Controller target outside physical servo range.')
      }
      this.reset()
      for (let i = 0; i < 3; i++)
        if (!near(this.d.xpos[hoop * 3 + i], contract.scoreGate.hoopCenter[i]))
          throw new Error('Physical hoop position differs from score gate.')
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  reset(style = this.style) {
    if ((style === 'trained') !== 'drive' in this.contract.controller)
      throw new Error('Shot style requires a different basketball model.')
    this.style = style
    this.engine.mj_resetData(this.m, this.d)
    const a: Initial = style === 'lift' || style === 'trained' ? this.contract.initial : cradle
    this.d.qpos.set(a.qpos)
    this.d.qvel.set(a.qvel)
    this.d.ctrl.set(a.ctrl)
    this.engine.mj_forward(this.m, this.d)
    if (a.qaccWarmstart) this.d.qacc_warmstart.set(a.qaccWarmstart)
    this.steps = 0
    this.prior = this.ball
    this.left = this.right = this.made = false
    this.touchingLeft = this.touchingRight = false
    this.lastContact = -Infinity
    this.releaseHeight = null
    this.finalPads.clear()
    this.holdSteps = this.holdBoth = 0
    this.fell = false
    this.releaseGap = this.crossingTime = null
    this.measuredCrossing = null
    this.maxTilt = this.rootTilt
    this.minHeight = this.d.qpos[2]
    this.maxBallHeight = this.ball[2]
    this.contacts()
  }
  private contacts() {
    const contacts = this.d.contact
    let left = false,
      right = false
    this.touchingLeft = this.touchingRight = false
    this.finalPads.clear()
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const contact = contacts.get(i)!
        const a = contact.geom1,
          b = contact.geom2,
          touching = contact.dist <= 0
        contact.delete()
        if (!touching) continue
        const other = a === this.ballId ? b : b === this.ballId ? a : -1
        if (other >= 0) {
          // The display follows the entire hand during the roll onto the heel.
          // The score still requires contact with both named rubber surfaces.
          const body = this.m.geom_bodyid
          this.touchingLeft ||= body[other] === body[this.leftId]
          this.touchingRight ||= body[other] === body[this.rightId]
          left ||= other === this.leftId
          right ||= other === this.rightId
        }
        if (a === this.floorId && this.padIds.has(b)) this.finalPads.add(b)
        if (b === this.floorId && this.padIds.has(a)) this.finalPads.add(a)
      }
    } finally {
      contacts.delete()
    }
    return { left, right }
  }
  step() {
    if (this.finished) return
    const c = this.contract.controller,
      t = this.time,
      initial = this.contract.initial
    if ('drive' in c) {
      c.drive(this.d.ctrl as Float64Array, t, this.d)
    } else if (this.style === 'set' || this.style === 'arc') {
      setShot(this.d.ctrl as Float64Array, this.style, t, this.d.qpos[0] - cradle.qpos[0], this.d.qvel[0])
    } else {
      const s1 = smoothstep((t - c.holdSeconds) / c.swingSeconds),
        s2 = smoothstep((t - c.recoveryStartSeconds) / c.recoverySeconds)
      for (let i = 0; i < 29; i++)
        this.d.ctrl[i] =
          (initial.ctrl[i] + (c.swingCtrl[i] - initial.ctrl[i]) * s1) * (1 - s2) + c.recoveryCtrl[i] * s2
    }
    this.engine.mj_step(this.m, this.d)
    this.steps++
    if (
      !this.d.qpos.every(Number.isFinite) ||
      !this.d.qvel.every(Number.isFinite) ||
      Math.abs(this.d.time - this.time) > 1e-5
    )
      throw new Error('Invalid humanoid physics state.')
    const { left, right } = this.contacts()
    const pos = this.ball,
      g = this.contract.scoreGate
    if (t < c.holdSeconds) {
      this.holdSteps++
      if (left && right) this.holdBoth++
    } else {
      if (left || right) {
        this.left ||= left
        this.right ||= right
      }
      if (this.style === 'trained' ? this.touchingLeft || this.touchingRight : left || right) {
        this.releaseHeight = pos[2]
        this.lastContact = this.time
      }
      if (this.measuredCrossing === null) {
        this.measuredCrossing = crossing(this.prior, pos, g.hoopCenter)
        if (this.measuredCrossing !== null) {
          this.releaseGap = Number.isFinite(this.lastContact) ? this.time - this.lastContact : null
          this.crossingTime = this.time
          this.made =
            this.left &&
            this.right &&
            this.releaseGap !== null &&
            this.releaseGap > g.minReleasedSeconds &&
            this.measuredCrossing <= g.clearanceRadius
        }
      }
    }
    this.prior = pos
    this.maxTilt = Math.max(this.maxTilt, this.rootTilt)
    this.minHeight = Math.min(this.minHeight, this.d.qpos[2])
    this.maxBallHeight = Math.max(this.maxBallHeight, pos[2])
    if (this.d.qpos[2] < 0.45) this.fell = true
    if (this.finished) {
      // Borrowed records are owned by MjData. Do not destroy (repeat-reset bug).
      const warnings = this.d.warning
      for (let i = 0; i < warnings.size(); i++)
        if (warnings.get(i)!.number > 0) throw new Error('MuJoCo reported invalid humanoid dynamics.')
    }
  }
  get time() {
    return this.steps * this.contract.timestep
  }
  get finished() {
    return this.fell || this.steps >= Math.round(this.contract.timeoutSeconds / this.contract.timestep)
  }
  get ball(): Vec3 {
    return [this.d.qpos[36], this.d.qpos[37], this.d.qpos[38]]
  }
  get rootTilt() {
    return tilt(Array.from(this.d.qpos.slice(3, 7) as Float64Array))
  }
  get result() {
    const u = this.contract.upright,
      rootHeight = this.d.qpos[2],
      rootTilt = this.rootTilt
    const rootSpeed = Math.hypot(...Array.from(this.d.qvel.slice(0, 6) as Float64Array))
    return {
      left: this.left,
      right: this.right,
      touchingLeft: this.touchingLeft,
      touchingRight: this.touchingRight,
      scored: this.made,
      crossing: this.measuredCrossing,
      rootHeight,
      rootTilt,
      rootSpeed,
      minRootHeight: this.minHeight,
      maxRootTilt: this.maxTilt,
      maxBallHeight: this.maxBallHeight,
      holdBothFraction: this.holdBoth / Math.max(this.holdSteps, 1),
      finalFootPads: this.finalPads.size,
      crossingTime: this.crossingTime,
      secondsSinceContact: this.releaseGap,
      releaseHeight: this.releaseHeight,
      upright:
        rootHeight >= u.minRootHeight &&
        rootTilt <= u.maxRootTilt &&
        rootSpeed <= u.maxRootSpeed &&
        this.finalPads.size >= u.minFootPads &&
        this.time >= this.contract.timeoutSeconds - 1e-5,
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
