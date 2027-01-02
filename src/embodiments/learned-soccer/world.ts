/** Simulation-only calibrated soccer practice. Actual official learned velocity
 * actor; free ball and robot dynamics, no hand/other-link credit, no replay,
 * attachments or state writes after an explicit reset. Ball-relative command
 * control uses privileged simulation state, not a trained soccer policy. */
import type { Engine } from '../../sim/physics'
import { sha256 } from '../../model/locomotion-contract'
import type { OfficialPolicy } from '../learned-g1/world'
import { G1Controller, countSwings, local, rotation, tilt, type Infer } from '../learned-g1/controller'

export type SoccerMode = 'neutral' | 'short-pass' | 'close-dribble'
export type SoccerCase = { x: number; y: number; yaw?: number; knee?: number }
export type SoccerPlan = {
  schema: 1
  kind: 'simulation-only-calibrated-g1-soccer-practice'
  physicsSha256: string
  sourcePhysicsSha256: string
  actorSha256: string
  radiusM: number
  massKg: number
  thinShellInertiaKgM2: number
  physicsDt: number
  actorDt: number
  contextSeed: number
  cases: SoccerCase[]
  modes: SoccerMode[]
}
const expect: (v: unknown, message: string) => asserts v = (v, message) => {
  if (!v) throw new Error('Soccer: ' + message)
}
const clip = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
export async function verifySoccer(
  raw: unknown,
  xml: Uint8Array,
  official: OfficialPolicy,
  onnx: Uint8Array,
) {
  const p = raw as SoccerPlan
  expect(
    p?.schema === 1 && p.kind === 'simulation-only-calibrated-g1-soccer-practice',
    'manifest identity',
  )
  expect(
    p.physicsSha256 === '520feb0e20fe2fd276a825a7e810575eabea8200f25977d99e5fc2f0d90bd8b9' &&
      (await sha256(xml)) === p.physicsSha256,
    'exact independently calibrated soccer model',
  )
  expect(
    p.sourcePhysicsSha256 === official.modelSha256 &&
      p.actorSha256 === official.onnxSha256 &&
      (await sha256(onnx)) === official.onnxSha256,
    'exact attributed Unitree actor and original training model',
  )
  expect(
    p.radiusM === 0.11 &&
      p.massKg === 0.43 &&
      Math.abs(p.thinShellInertiaKgM2 - (2 / 3) * 0.43 * 0.11 ** 2) < 1e-12 &&
      p.physicsDt === 0.005 &&
      p.actorDt === 0.02,
    'calibrated thin-shell football and policy timing',
  )
  expect(
    p.contextSeed === 281742 &&
      p.cases.length === 17 &&
      p.modes.join() === 'neutral,short-pass,close-dribble' &&
      p.cases.every(
        (c) =>
          Number.isFinite(c.x) &&
          c.x >= 0.448 &&
          c.x <= 0.472 &&
          Number.isFinite(c.y) &&
          c.y >= 0.098 &&
          c.y <= 0.122 &&
          Math.abs(c.yaw ?? 0) <= 0.003 &&
          Math.abs(c.knee ?? 0) <= 0.0005,
      ),
    'fixed independently evaluated scenarios',
  )
  return p
}
type Episode = {
  firstTick: number
  lastTick: number
  feet: string[]
  ballStart: number[]
  ballEnd: number[]
}
export type SoccerReadings = {
  time: number
  rootDisplacement: number[]
  ballDisplacement: number[]
  ballPeakHeight: number
  ballPeakSpeed: number
  ballGroundTicks: number
  ballNearGroundTicks: number
  ballFootTicks: number
  postTouchMaxBallDistance: number
  episodes: Episode[]
  otherContacts: string[]
  swings: number[]
  finalFeet: boolean[]
  minHeight: number
  peakTilt: number
  forceRatio: number
  rootSpeed: number
  ballFinalSpeed: number
  ballAhead: number
  ballLateral: number
}
export class SoccerWorld extends G1Controller {
  readonly ballGeom: number
  private readonly qBall: number
  private readonly vBall: number
  private lastTouch = -999
  private firstRoot: number[] = []
  private firstBall: number[] = []
  private r!: SoccerReadings
  private other = new Set<string>()
  mode: SoccerMode = 'short-pass'
  constructor(
    engine: Engine,
    xml: string,
    readonly plan: SoccerPlan,
    readonly official: OfficialPolicy,
    infer: Infer,
  ) {
    super(engine, xml, official, infer, expect)
    const m = this.m
    try {
      this.ballGeom = engine.mj_name2id(m, 5, 'soccer_ball')
      const joint = engine.mj_name2id(m, 3, 'soccer_ball_free')
      this.qBall = m.jnt_qposadr[joint]
      this.vBall = m.jnt_dofadr[joint]
      expect(
        m.nq === 43 &&
          m.nv === 41 &&
          m.neq === 0 &&
          m.opt.timestep === this.modelStep &&
          this.qBall === 36 &&
          this.vBall === 35,
        'free robot and ball with no attachments',
      )
      expect(this.ballGeom >= 0, 'soccer_ball')
      const b = m.geom_bodyid[this.ballGeom]
      expect(
        m.geom_size[this.ballGeom * 3] === plan.radiusM &&
          m.body_mass[b] === plan.massKg &&
          Array.from((m.body_inertia as Float64Array).slice(3 * b, 3 * b + 3)).every(
            (x) => Math.abs(x - plan.thinShellInertiaKgM2) < 1e-12,
          ) &&
          Array.from(m.opt.gravity).join() === '0,0,-9.81',
        'actual gravity and mass/inertia',
      )
      this.reset(plan.cases[0], 'short-pass')
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  get duration() {
    return this.mode === 'close-dribble' ? 7 : 5
  }
  get finished() {
    return this.ticks === Math.round(this.duration / this.modelStep)
  }
  get result() {
    return { ...this.r, otherContacts: [...this.other].sort() }
  }
  get qualified() {
    if (!this.finished || this.mode === 'neutral') return false
    const r = this.result,
      b = r.ballDisplacement,
      totalTicks = this.duration / this.modelStep
    const validTouch =
      r.minHeight > 0.72 &&
      r.peakTilt < 0.18 &&
      r.forceRatio <= 1.000001 &&
      r.finalFeet.every(Boolean) &&
      r.rootSpeed < 0.05 &&
      r.otherContacts.length === 0 &&
      r.ballFootTicks > 0 &&
      r.ballGroundTicks >= totalTicks * 0.2
    if (this.mode === 'short-pass')
      return (
        validTouch &&
        b[0] >= 0.25 &&
        b[0] <= 1.5 &&
        Math.abs(b[1]) <= 0.35 &&
        r.ballPeakHeight < 0.17 &&
        r.ballNearGroundTicks >= totalTicks * 0.93 &&
        r.ballFinalSpeed < 0.08
      )
    return (
      validTouch &&
      b[0] > 0.65 &&
      b[0] < 3 &&
      Math.abs(b[1]) < 0.45 &&
      r.ballPeakHeight < 0.145 &&
      r.ballNearGroundTicks >= totalTicks * 0.97 &&
      r.ballFinalSpeed < 0.5 &&
      r.episodes.length >= 3 &&
      r.rootDisplacement[0] > 0.65 &&
      r.postTouchMaxBallDistance < 0.95 &&
      r.ballAhead > 0.03 &&
      r.ballAhead < 0.65 &&
      Math.abs(r.ballLateral) < 0.28
    )
  }
  reset(c: SoccerCase, mode: SoccerMode) {
    expect(
      this.plan.cases.some((p) => JSON.stringify(p) === JSON.stringify(c)) &&
        this.plan.modes.includes(mode),
      'only fixed validated practice scenarios',
    )
    this.resetController(c.yaw, c.knee)
    this.lastTouch = -999
    this.other.clear()
    this.mode = mode
    this.d.qpos.set([c.x, c.y, 0.11], this.qBall)
    this.d.qvel.fill(0, this.vBall, this.vBall + 6)
    this.engine.mj_forward(this.m, this.d)
    expect(this.contacts(this.ballGeom).hits.length === 0, 'initial ball free of robot contact')
    const q = this.d.qpos
    this.firstRoot = Array.from(q.subarray(0, 3))
    this.firstBall = Array.from(q.subarray(this.qBall, this.qBall + 3))
    this.r = {
      time: 0,
      rootDisplacement: [0, 0, 0],
      ballDisplacement: [0, 0, 0],
      ballPeakHeight: 0.11,
      ballPeakSpeed: 0,
      ballGroundTicks: 0,
      ballNearGroundTicks: 0,
      ballFootTicks: 0,
      postTouchMaxBallDistance: 0,
      episodes: [],
      otherContacts: [],
      swings: [0, 0],
      finalFeet: [false, false],
      minHeight: 2,
      peakTilt: 0,
      forceRatio: 0,
      rootSpeed: 0,
      ballFinalSpeed: 0,
      ballAhead: c.x,
      ballLateral: c.y,
    }
  }
  private command() {
    const seconds = this.time
    const cmd = new Float32Array(3)
    const end = this.mode === 'close-dribble' ? 5.2 : 2.6
    if (
      this.mode === 'neutral' ||
      seconds < 0.2 ||
      seconds >= end ||
      (this.mode === 'short-pass' && this.r.episodes.length && this.lastTouch < this.ticks - 4)
    )
      return cmd
    if (this.mode === 'short-pass') {
      cmd[0] = 0.5
      return cmd
    }
    // Exact slow body-local composition, measured simulation state only.
    const q = this.d.qpos,
      R = rotation(q, 3)
    const dx = q[this.qBall] - q[0],
      dy = q[this.qBall + 1] - q[1],
      ld = local(R, [dx, dy, 0])
    const yaw = Math.atan2(R[3], R[0]),
      target = 0.11 - clip(0.5 * (q[this.qBall + 1] - this.firstBall[1]), -0.04, 0.04)
    cmd[0] = ld[0] > 0.08 ? clip(0.3 + 1.6 * (ld[0] - 0.32), 0.08, 0.6) : 0
    cmd[1] = clip(2 * (ld[1] - target), -0.2, 0.2)
    cmd[2] = clip(-1.2 * yaw, -0.25, 0.25)
    return cmd
  }
  async step() {
    expect(!this.finished, 'reset before repeating a completed drill')
    const sample = this.observe(this.command())
    const action = await this.infer(sample.obs)
    if (!this.apply(sample, action, 'typed finite official action')) return false
    const r = this.r
    let feet = r.finalFeet
    for (let j = 0; j < 4; j++) {
      this.tick(r)
      const ct = this.contacts(this.ballGeom)
      feet = ct.feet
      const q = this.d.qpos as Float64Array
      r.ballGroundTicks += Number(ct.ground)
      r.ballNearGroundTicks += Number(q[this.qBall + 2] <= 0.135)
      if (ct.hits.length) this.recordTouch(ct.hits, q)
      if (r.episodes.length)
        r.postTouchMaxBallDistance = Math.max(
          r.postTouchMaxBallDistance,
          Math.hypot(q[this.qBall] - q[0], q[this.qBall + 1] - q[1]),
        )
      r.ballPeakHeight = Math.max(r.ballPeakHeight, q[this.qBall + 2])
      const v = this.d.qvel
      r.ballFinalSpeed = Math.hypot(v[this.vBall], v[this.vBall + 1], v[this.vBall + 2])
      r.ballPeakSpeed = Math.max(r.ballPeakSpeed, r.ballFinalSpeed)
    }
    countSwings(r.finalFeet, feet, r.swings)
    const { qpos: q, qvel: v } = this.d
    r.finalFeet = feet
    r.peakTilt = Math.max(r.peakTilt, tilt(q))
    r.minHeight = Math.min(r.minHeight, q[2])
    r.rootDisplacement = this.firstRoot.map((x, i) => q[i] - x)
    r.ballDisplacement = this.firstBall.map((x, i) => q[this.qBall + i] - x)
    r.ballAhead = q[this.qBall] - q[0]
    r.ballLateral = q[this.qBall + 1] - q[1]
    r.rootSpeed = Math.hypot(v[0], v[1])
    r.time = this.time
    expect(
      r.minHeight > 0.65 && r.peakTilt < 0.22 && r.forceRatio <= 1.000001 && q.every(Number.isFinite),
      'left tested physical envelope; reset required',
    )
    return true
  }
  private recordTouch(hits: number[], q: Float64Array) {
    const touch = new Set<string>()
    for (const geom of hits) {
      if (this.feet[0].includes(geom)) touch.add('left')
      else if (this.feet[1].includes(geom)) touch.add('right')
      else this.other.add(this.engine.mj_id2name(this.m, 5, geom) || 'geom' + geom)
    }
    if (!touch.size) return
    const r = this.r,
      ball = Array.from(q.subarray(this.qBall, this.qBall + 3))
    r.ballFootTicks++
    const episode = r.episodes.at(-1)
    if (!episode || this.ticks - this.lastTouch >= 16) {
      r.episodes.push({
        firstTick: this.ticks,
        lastTick: this.ticks,
        feet: [...touch].sort(),
        ballStart: ball,
        ballEnd: [...ball],
      })
    } else {
      episode.lastTick = this.ticks
      episode.feet = [...new Set([...episode.feet, ...touch])].sort()
      episode.ballEnd = ball
    }
    this.lastTouch = this.ticks
  }
}
