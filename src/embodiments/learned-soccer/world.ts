/** Simulation-only calibrated soccer practice. Actual official learned velocity
 * actor; free ball and robot dynamics, no hand/other-link credit, no replay,
 * attachments or state writes after an explicit reset. Ball-relative command
 * control uses privileged simulation state, not a trained soccer policy. */
import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import { rotation, type OfficialPolicy } from '../learned-g1/world'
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
const digest = async (b: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b).buffer)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
const clip = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const local = (r: number[], v: number[]) => [
  r[0] * v[0] + r[3] * v[1] + r[6] * v[2],
  r[1] * v[0] + r[4] * v[1] + r[7] * v[2],
  r[2] * v[0] + r[5] * v[1] + r[8] * v[2],
]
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
      (await digest(xml)) === p.physicsSha256,
    'exact independently calibrated soccer model',
  )
  expect(
    p.sourcePhysicsSha256 === official.modelSha256 &&
      p.actorSha256 === official.onnxSha256 &&
      (await digest(onnx)) === official.onnxSha256,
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
export class SoccerWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies = new Map<string, number>()
  readonly ballGeom: number
  private floor: number
  private feet: number[][]
  private q: number
  private v: number
  private qadr: number[]
  private vadr: number[]
  private order: number[]
  private ticks = 0
  private epoch = 0
  private phase = 0
  private last = new Float32Array(29)
  private prior = [false, false]
  private lastTouch = -999
  private firstRoot: number[] = []
  private firstBall: number[] = []
  private r!: SoccerReadings
  private other = new Set<string>()
  mode: SoccerMode = 'short-pass'
  constructor(
    private engine: Engine,
    xml: string,
    readonly plan: SoccerPlan,
    readonly official: OfficialPolicy,
    private infer: (obs: Float32Array) => Promise<Float32Array>,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const m = this.m
    const id = (kind: number, name: string) => {
      const j = engine.mj_name2id(m, kind, name)
      expect(j >= 0, name)
      return j
    }
    this.ballGeom = id(5, 'soccer_ball')
    this.floor = id(5, 'floor')
    const ballJoint = id(3, 'soccer_ball_free')
    this.q = m.jnt_qposadr[ballJoint]
    this.v = m.jnt_dofadr[ballJoint]
    this.feet = ['left', 'right'].map((s) =>
      Array.from({ length: 7 }, (_, i) => id(5, s + '_foot' + (i + 1) + '_collision')),
    )
    const jids = official.jointNames.map((n) => id(3, n))
    this.qadr = jids.map((i) => m.jnt_qposadr[i])
    this.vadr = jids.map((i) => m.jnt_dofadr[i])
    this.order = Array.from({ length: 29 }, (_, i) => jids.indexOf(m.actuator_trnid[2 * i]))
    try {
      expect(
        m.nq === 43 &&
          m.nv === 41 &&
          m.nu === 29 &&
          m.neq === 0 &&
          m.opt.timestep === 0.005 &&
          this.q === 36 &&
          this.v === 35,
        'free robot and ball with no attachments',
      )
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
      expect(
        new Set(this.order).size === 29 &&
          this.order.every((i) => i >= 0) &&
          Array.from(m.actuator_forcelimited).every(Boolean),
        'original named force-limited servo mapping',
      )
      for (const name of official.visualBodies) this.bodies.set(name, id(1, name))
      this.reset(plan.cases[0], 'short-pass')
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  get time() {
    return this.ticks * 0.005
  }
  get duration() {
    return this.mode === 'close-dribble' ? 7 : 5
  }
  get finished() {
    return this.ticks === Math.round(this.duration / 0.005)
  }
  get result() {
    return { ...this.r, otherContacts: [...this.other].sort() }
  }
  get qualified() {
    if (!this.finished || this.mode === 'neutral') return false
    const r = this.result,
      b = r.ballDisplacement,
      dur = this.duration
    const safe =
      r.minHeight > 0.72 &&
      r.peakTilt < 0.18 &&
      r.forceRatio <= 1.000001 &&
      r.finalFeet.every(Boolean) &&
      r.rootSpeed < 0.05 &&
      r.otherContacts.length === 0
    if (this.mode === 'short-pass')
      return (
        safe &&
        r.ballFootTicks > 0 &&
        b[0] >= 0.25 &&
        b[0] <= 1.5 &&
        Math.abs(b[1]) <= 0.35 &&
        r.ballPeakHeight < 0.17 &&
        r.ballNearGroundTicks >= (dur / 0.005) * 0.93 &&
        r.ballGroundTicks >= (dur / 0.005) * 0.2 &&
        r.ballFinalSpeed < 0.08
      )
    const lane =
      safe &&
      r.ballFootTicks > 0 &&
      b[0] > 0.5 &&
      b[0] < 3 &&
      Math.abs(b[1]) < 0.45 &&
      r.ballPeakHeight < 0.145 &&
      r.ballNearGroundTicks >= (dur / 0.005) * 0.97 &&
      r.ballGroundTicks >= (dur / 0.005) * 0.2 &&
      r.ballFinalSpeed < 0.5
    return (
      lane &&
      r.episodes.length >= 3 &&
      r.rootDisplacement[0] > 0.65 &&
      b[0] > 0.65 &&
      r.postTouchMaxBallDistance < 0.95 &&
      r.ballAhead > 0.03 &&
      r.ballAhead < 0.65 &&
      Math.abs(r.ballLateral) < 0.28
    )
  }
  cancelPendingStep() {
    this.epoch++
  }
  reset(c: SoccerCase, mode: SoccerMode) {
    expect(
      this.plan.cases.some((p) => JSON.stringify(p) === JSON.stringify(c)) &&
        this.plan.modes.includes(mode),
      'only fixed validated practice scenarios',
    )
    this.epoch++
    this.ticks = 0
    this.phase = 0
    this.last.fill(0)
    this.prior = [false, false]
    this.lastTouch = -999
    this.other.clear()
    this.mode = mode
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    this.d.qpos.set([c.x, c.y, 0.11], this.q)
    this.d.qvel.fill(0, this.v, this.v + 6)
    if (c.yaw) this.d.qpos.set([Math.cos(c.yaw / 2), 0, 0, Math.sin(c.yaw / 2)], 3)
    if (c.knee) this.d.qpos[this.qadr[this.official.jointNames.indexOf('left_knee_joint')]] += c.knee
    this.engine.mj_forward(this.m, this.d)
    const ct = this.contacts()
    expect(ct.touch.size === 0 && ct.other.size === 0, 'initial ball free of robot contact')
    this.firstRoot = Array.from(this.d.qpos.slice(0, 3))
    this.firstBall = Array.from(this.d.qpos.slice(this.q, this.q + 3))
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
  private contacts() {
    const f = [false, false],
      touch = new Set<string>(),
      other = new Set<string>()
    let ground = false
    const list = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const ct = list.get(i)!,
          a = ct.geom1,
          b = ct.geom2,
          g = a === this.floor ? b : b === this.floor ? a : -1
        for (let j = 0; j < 2; j++) if (this.feet[j].includes(g)) f[j] = true
        if (a === this.ballGeom || b === this.ballGeom) {
          const o = a === this.ballGeom ? b : a
          if (o === this.floor) ground = true
          else if (this.feet[0].includes(o)) touch.add('left')
          else if (this.feet[1].includes(o)) touch.add('right')
          else other.add(this.engine.mj_id2name(this.m, 5, o) || 'geom' + o)
        }
        ct.delete()
      }
    } finally {
      list.delete()
    }
    return { f, touch, other, ground }
  }
  async step() {
    expect(!this.finished, 'reset before repeating a completed drill')
    const epoch = this.epoch,
      r = this.r,
      seconds = (this.ticks / 4) * 0.02,
      q = this.d.qpos,
      R = rotation(Array.from(q.slice(3, 7))),
      cmd = new Float32Array(3)
    const end = this.mode === 'close-dribble' ? 5.2 : 2.6
    if (
      this.mode !== 'neutral' &&
      seconds >= 0.2 &&
      seconds < end &&
      !(this.mode === 'short-pass' && r.episodes.length && this.lastTouch < this.ticks - 4)
    ) {
      cmd[0] = this.mode === 'short-pass' ? 0.5 : 0.3
      if (this.mode === 'close-dribble') {
        // Exact slow body-local composition, measured simulation state only.
        const dx = q[this.q] - q[0],
          dy = q[this.q + 1] - q[1],
          ld = local(R, [dx, dy, 0])
        const yaw = Math.atan2(R[3], R[0]),
          target = 0.11 - clip(0.5 * (q[this.q + 1] - this.firstBall[1]), -0.04, 0.04)
        cmd[0] = ld[0] > 0.08 ? clip(0.3 + 1.6 * (ld[0] - 0.32), 0.08, 0.6) : 0
        cmd[1] = clip(2 * (ld[1] - target), -0.2, 0.2)
        cmd[2] = clip(-1.2 * yaw, -0.25, 0.25)
      }
    }
    const phase = (this.phase + 0.02 / 0.6) % 1,
      gp =
        Math.hypot(...cmd) < 0.1 ? [0, 0] : [Math.sin(2 * Math.PI * phase), Math.cos(2 * Math.PI * phase)]
    const obs = new Float32Array([
      ...this.d.qvel.slice(3, 6),
      ...local(R, [0, 0, -1]),
      ...cmd,
      ...gp,
      ...this.qadr.map((j, i) => q[j] - Math.fround(this.official.defaultJointPos[i])),
      ...this.vadr.map((j) => this.d.qvel[j]),
      ...this.last,
    ])
    const output = await this.infer(obs)
    if (epoch !== this.epoch) return false
    expect(output.length === 29 && output.every(Number.isFinite), 'typed finite official action')
    this.last = Float32Array.from(output)
    this.phase = phase
    for (let i = 0; i < 29; i++) {
      const j = this.order[i]
      this.d.ctrl[i] = Math.fround(
        Math.fround(this.official.defaultJointPos[j]) +
          Math.fround(Math.fround(this.official.actionScale[j]) * this.last[j]),
      )
    }
    let feet = [false, false]
    for (let j = 0; j < 4; j++) {
      this.engine.mj_step(this.m, this.d)
      this.ticks++
      const ct = this.contacts()
      feet = ct.f
      r.ballGroundTicks += Number(ct.ground)
      r.ballNearGroundTicks += Number(q[this.q + 2] <= 0.135)
      for (const n of ct.other) this.other.add(n)
      for (let i = 0; i < 29; i++)
        r.forceRatio = Math.max(
          r.forceRatio,
          Math.abs(this.d.actuator_force[i]) /
            Math.max(
              Math.abs(this.m.actuator_forcerange[i * 2]),
              Math.abs(this.m.actuator_forcerange[i * 2 + 1]),
            ),
        )
      if (ct.touch.size) {
        r.ballFootTicks++
        if (this.ticks - this.lastTouch >= 16 || r.episodes.length === 0)
          r.episodes.push({
            firstTick: this.ticks,
            lastTick: this.ticks,
            feet: [...ct.touch].sort(),
            ballStart: Array.from(q.slice(this.q, this.q + 3)),
            ballEnd: Array.from(q.slice(this.q, this.q + 3)),
          })
        else {
          const e = r.episodes.at(-1)!
          e.lastTick = this.ticks
          e.feet = [...new Set([...e.feet, ...ct.touch])].sort()
          e.ballEnd = Array.from(q.slice(this.q, this.q + 3))
        }
        this.lastTouch = this.ticks
      }
      if (r.episodes.length)
        r.postTouchMaxBallDistance = Math.max(
          r.postTouchMaxBallDistance,
          Math.hypot(q[this.q] - q[0], q[this.q + 1] - q[1]),
        )
      r.ballPeakHeight = Math.max(r.ballPeakHeight, q[this.q + 2])
      r.ballPeakSpeed = Math.max(r.ballPeakSpeed, Math.hypot(...this.d.qvel.slice(this.v, this.v + 3)))
    }
    for (let i = 0; i < 2; i++) if (this.prior[i] && !feet[i] && feet[1 - i]) r.swings[i]++
    this.prior = feet
    r.finalFeet = feet
    r.peakTilt = Math.max(r.peakTilt, 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5]))))
    r.minHeight = Math.min(r.minHeight, q[2])
    r.rootDisplacement = Array.from((q as Float64Array).slice(0, 3)).map((v, i) => v - this.firstRoot[i])
    r.ballDisplacement = Array.from((q as Float64Array).slice(this.q, this.q + 3)).map(
      (v, i) => v - this.firstBall[i],
    )
    r.ballAhead = q[this.q] - q[0]
    r.ballLateral = q[this.q + 1] - q[1]
    r.rootSpeed = Math.hypot(this.d.qvel[0], this.d.qvel[1])
    r.ballFinalSpeed = Math.hypot(...this.d.qvel.slice(this.v, this.v + 3))
    r.time = this.time
    expect(
      r.minHeight > 0.65 &&
        r.peakTilt < 0.22 &&
        r.forceRatio <= 1.000001 &&
        Array.from(q).every(Number.isFinite),
      'left tested physical envelope; reset required',
    )
    return true
  }
  dispose() {
    this.epoch++
    this.d.delete()
    this.m.delete()
  }
}
