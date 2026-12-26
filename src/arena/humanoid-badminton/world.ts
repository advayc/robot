import type { MjModel, MjData } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import { smoothstep, tilt } from '../humanoid/scoring'
import type { ReturnContract, ServeCase } from './contract'

/** Exact native scripted controller and physical contact/drag measurement. */
export class HumanoidBadmintonWorld {
  readonly m: MjModel
  readonly d: MjData
  private shuttle: number
  private shuttleGeoms: Set<number>
  private racket: number
  private racketGeoms: Set<number>
  private netGeoms: Set<number>
  private pads: Set<number>
  private floor: number
  private finalPads = new Set<number>()
  private prior: number[] = []
  private lastRacket: number[] = []
  private startLegs: number[] = []
  private use: ServeCase
  private ticks = 0
  private stopped = false
  private hit = false
  private active = false
  private netHit = false
  private clearance: number | null = null
  private landing: number[] | null = null
  private contactTime: number | null = null
  private contactPair: string[] | null = null
  private crossingTime: number | null = null
  private maxRacketSpeed = 0
  private hitSpeed: number | null = null
  private maxOutboundSpeed = 0
  private maxTilt = 0
  private minHeight = Infinity
  private measuredLegDelta = 0
  private velocityBuffer = new Float64Array(6)
  constructor(
    private engine: Engine,
    xml: string,
    readonly spec: ReturnContract,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const m = this.m
    this.use = spec.serveCases[0]
    try {
      this.shuttle = engine.mj_name2id(m, 1, 'sports_shuttle')
      this.racket = engine.mj_name2id(m, 6, 'racket_center')
      this.floor = engine.mj_name2id(m, 5, 'floor')
      const ids = (names: string[]) => new Set(names.map((n) => engine.mj_name2id(m, 5, n)))
      this.shuttleGeoms = ids(['shuttle_cork', 'shuttle_skirt'])
      this.racketGeoms = ids(['racket_face', ...Array.from({ length: 24 }, (_, i) => 'racket_rim_' + i)])
      this.netGeoms = ids(['net', 'net_post_left', 'net_post_right'])
      this.pads = ids(
        ['left', 'right'].flatMap((side) => Array.from({ length: 4 }, (_, i) => side + '_contact_' + i)),
      )
      if (
        m.nq !== 43 ||
        m.nv !== 41 ||
        m.nu !== 29 ||
        Math.abs(m.opt.timestep - spec.timestep) > 1e-8 ||
        this.shuttle < 1 ||
        this.racket < 0 ||
        this.floor < 0 ||
        [this.shuttleGeoms, this.racketGeoms, this.netGeoms, this.pads].some((s) => s.has(-1)) ||
        Math.abs(m.body_mass[this.shuttle] - 0.005) > 1e-9 ||
        Array.from(m.opt.gravity as Float64Array).some(
          (v, i) => Math.abs(v - spec.aerodynamics.gravity[i]) > 1e-9,
        )
      )
        throw new Error('Badminton model does not match official G1 and real shuttle geometry contract.')
      // Original force-limited G1 servos retain physical control limits.
      for (let i = 0; i < 29; i++) {
        if (!m.actuator_ctrllimited[i] || !m.actuator_forcelimited[i])
          throw new Error('Missing actual G1 servo limits.')
        for (const ctrl of [
          spec.initial.ctrl,
          spec.controller.swingCtrl,
          spec.controller.recoveryCtrl,
          ...spec.serveCases.flatMap((c) => (c.swingCtrl ? [c.swingCtrl] : [])),
        ]) {
          if (
            ctrl[i] < m.actuator_ctrlrange[2 * i] - 1e-9 ||
            ctrl[i] > m.actuator_ctrlrange[2 * i + 1] + 1e-9
          )
            throw new Error('Racket controller exceeds actuator range.')
        }
      }
      this.reset(this.use)
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  reset(serve: ServeCase) {
    if (!this.spec.serveCases.includes(serve)) throw new Error('Unknown calibrated serve context.')
    this.use = serve
    const d = this.d,
      a = this.spec.initial
    this.engine.mj_resetData(this.m, d)
    d.qpos.set(a.robotQpos, 0)
    d.qpos.set(serve.shuttleQpos, 36)
    d.qvel.set(a.robotQvel, 0)
    d.qvel.set(serve.shuttleQvel, 35)
    d.ctrl.set(a.ctrl)
    this.engine.mj_forward(this.m, d)
    this.ticks = 0
    this.stopped = this.hit = this.active = this.netHit = false
    this.clearance = null
    this.landing = null
    this.contactTime = this.crossingTime = this.hitSpeed = null
    this.contactPair = null
    this.finalPads.clear()
    this.maxTilt = 0
    this.maxRacketSpeed = this.maxOutboundSpeed = this.measuredLegDelta = 0
    this.minHeight = d.qpos[2]
    this.prior = this.shuttlePosition
    this.lastRacket = this.racketPosition
    this.startLegs = Array.from(d.qpos.slice(7, 19) as Float64Array)
  }
  private drag() {
    const a = this.spec.aerodynamics,
      d = this.d
    const v = Array.from(d.qvel.slice(35, 38) as Float64Array)
    const f = v.map((x) => -a.dragCoefficient * Math.hypot(...v) * x)
    this.engine.mj_objectVelocity(this.m, d, 1, this.shuttle, this.velocityBuffer, 0)
    const r = d.xmat,
      k = this.shuttle * 9,
      p = a.pressureOffset
    const o = [
      r[k] * p[0] + r[k + 1] * p[1] + r[k + 2] * p[2],
      r[k + 3] * p[0] + r[k + 4] * p[1] + r[k + 5] * p[2],
      r[k + 6] * p[0] + r[k + 7] * p[1] + r[k + 8] * p[2],
    ]
    const torque = [o[1] * f[2] - o[2] * f[1], o[2] * f[0] - o[0] * f[2], o[0] * f[1] - o[1] * f[0]]
    for (let i = 0; i < 3; i++) {
      d.xfrc_applied[this.shuttle * 6 + i] = f[i]
      d.xfrc_applied[this.shuttle * 6 + 3 + i] =
        torque[i] - a.angularDragCoefficient * this.velocityBuffer[i]
    }
  }
  step() {
    if (this.finished) return
    const c = this.spec.controller,
      g = this.spec.scoreGate,
      d = this.d,
      t = this.time
    const pre = this.spec.initial.ctrl,
      swing = this.use.swingCtrl ?? c.swingCtrl,
      duration = this.use.swingSeconds ?? c.swingSeconds
    const a = smoothstep((t - this.use.delaySeconds) / duration),
      b = smoothstep((t - c.recoveryStartSeconds) / c.recoverySeconds)
    for (let i = 0; i < 29; i++) d.ctrl[i] = (pre[i] + (swing[i] - pre[i]) * a) * (1 - b) + pre[i] * b
    this.drag()
    this.engine.mj_step(this.m, d)
    this.ticks++
    if (
      !Array.from(d.qpos as Float64Array).every(Number.isFinite) ||
      !Array.from(d.qvel as Float64Array).every(Number.isFinite) ||
      Math.abs(d.time - this.time) > 1e-5
    )
      throw new Error('Invalid humanoid badminton dynamics.')
    const pos = this.shuttlePosition,
      racket = this.racketPosition
    const racketSpeed = Math.hypot(...racket.map((x, i) => (x - this.lastRacket[i]) / this.spec.timestep))
    this.lastRacket = racket
    this.maxRacketSpeed = Math.max(this.maxRacketSpeed, racketSpeed)
    this.finalPads.clear()
    const contacts = d.contact
    try {
      for (let i = 0; i < d.ncon; i++) {
        const c = contacts.get(i)!,
          a = c.geom1,
          b = c.geom2,
          touching = c.dist <= 0
        c.delete()
        if (!touching) continue
        const shuttle = this.shuttleGeoms.has(a) || this.shuttleGeoms.has(b)
        if (!this.hit && shuttle && (this.racketGeoms.has(a) || this.racketGeoms.has(b))) {
          this.hit = true
          this.contactTime = this.time
          this.hitSpeed = racketSpeed
          this.active =
            t > this.use.delaySeconds &&
            t < this.use.delaySeconds + duration + 0.15 &&
            racketSpeed > g.activeRacketMinSpeedMps
          this.contactPair = [this.engine.mj_id2name(this.m, 5, a), this.engine.mj_id2name(this.m, 5, b)]
        }
        if (this.hit && shuttle && (this.netGeoms.has(a) || this.netGeoms.has(b))) this.netHit = true
        if (a === this.floor || b === this.floor) {
          if (this.pads.has(a)) this.finalPads.add(a)
          if (this.pads.has(b)) this.finalPads.add(b)
          if (this.landing === null && shuttle) this.landing = pos.slice(0, 2)
        }
      }
    } finally {
      contacts.delete()
    }
    if (this.hit) {
      this.maxOutboundSpeed = Math.max(this.maxOutboundSpeed, d.qvel[35])
      if (this.clearance === null && this.prior[0] < 0 && pos[0] >= 0) {
        const f = -this.prior[0] / (pos[0] - this.prior[0])
        this.clearance =
          this.prior[2] + f * (pos[2] - this.prior[2]) - g.netTop - g.conservativeShuttleClearanceRadius
        this.crossingTime = this.time
      }
    }
    this.prior = pos
    this.maxTilt = Math.max(this.maxTilt, this.rootTilt)
    this.minHeight = Math.min(this.minHeight, d.qpos[2])
    for (let i = 0; i < 12; i++)
      this.measuredLegDelta = Math.max(this.measuredLegDelta, Math.abs(d.qpos[7 + i] - this.startLegs[i]))
    if (d.qpos[2] < 0.45) this.stopped = true
    if (this.finished) {
      const warnings = d.warning
      for (let i = 0; i < warnings.size(); i++)
        if (warnings.get(i)!.number > 0)
          throw new Error('MuJoCo reported invalid humanoid badminton state.')
    }
  }
  get shuttlePosition() {
    return Array.from(this.d.qpos.slice(36, 39) as Float64Array)
  }
  get racketPosition() {
    return Array.from(this.d.site_xpos.slice(this.racket * 3, this.racket * 3 + 3) as Float64Array)
  }
  get time() {
    return this.ticks * this.spec.timestep
  }
  get finished() {
    return this.stopped || this.ticks >= Math.round(this.spec.timeoutSeconds / this.spec.timestep)
  }
  get rootTilt() {
    return tilt(Array.from(this.d.qpos.slice(3, 7) as Float64Array))
  }
  get result() {
    const g = this.spec.scoreGate,
      u = this.spec.recovery,
      rootHeight = this.d.qpos[2],
      rootTilt = this.rootTilt
    const rootSpeed = Math.hypot(...Array.from(this.d.qvel.slice(0, 6) as Float64Array))
    const score =
      this.hit &&
      this.active &&
      !this.netHit &&
      this.clearance !== null &&
      this.clearance > 0 &&
      this.landing !== null &&
      this.landing[0] >= g.landingMinX &&
      this.landing[0] <= g.landingMaxX &&
      Math.abs(this.landing[1]) <= g.landingMaxAbsY
    return {
      score,
      recovered:
        rootHeight >= u.minHeight &&
        rootTilt <= u.maxTiltRad &&
        rootSpeed <= u.maxRootSpeed &&
        this.finalPads.size >= u.minFootPads &&
        this.finished,
      hit: this.hit,
      active: this.active,
      netHit: this.netHit,
      clearance: this.clearance,
      landing: this.landing,
      contactTime: this.contactTime,
      contactPair: this.contactPair,
      crossingTime: this.crossingTime,
      rootHeight,
      rootTilt,
      rootSpeed,
      minHeight: this.minHeight,
      maxTilt: this.maxTilt,
      finalPads: this.finalPads.size,
      maxRacketSpeed: this.maxRacketSpeed,
      hitSpeed: this.hitSpeed,
      maxOutboundSpeed: this.maxOutboundSpeed,
      measuredLegDelta: this.measuredLegDelta,
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
