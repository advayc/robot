/** Benign simulated foam-ball rolling lane + voluntary learned sidestep.
 * The ball's passive initial lane and roll speed are fixed curriculum inputs;
 * no target selection, throwing, tracking, attacking, or hardware commands.
 * After scenario reset only original learned actuator controls are written. */
import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import { rotation, type OfficialPolicy } from '../learned-g1/world'
export type FoamCase = {
  startX: number
  laneY: number
  rollSpeed: number
  initialYaw?: number
  leftKnee?: number
}
export type DefenseManifest = {
  schema: 1
  kind: 'simulation-only-foam-dodgeball-voluntary-lane-clear'
  sourcePhysicsSha256: string
  physicsSha256: string
  officialCheckpointSha256: string
  ball: { name: 'foam_ball'; radiusM: number; massKg: number }
  physicsDt: number
  actorDt: number
  cue: {
    startSeconds: number
    endSeconds: number
    velocityCommand: number[]
    otherwise: number[]
    durationSeconds: number
  }
  scenarios: FoamCase[]
  perturbations: FoamCase[]
}
const check: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error('Foam defense: ' + message)
}
const hash = async (b: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b).buffer)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
const local = (r: number[], v: number[]) => [
  r[0] * v[0] + r[3] * v[1] + r[6] * v[2],
  r[1] * v[0] + r[4] * v[1] + r[7] * v[2],
  r[2] * v[0] + r[5] * v[1] + r[8] * v[2],
]
export async function verifyFoamDefense(
  raw: unknown,
  xml: Uint8Array,
  official: OfficialPolicy,
  onnx: Uint8Array,
) {
  const p = raw as DefenseManifest
  check(
    p?.schema === 1 && p.kind === 'simulation-only-foam-dodgeball-voluntary-lane-clear',
    'manifest identity',
  )
  check(
    p.sourcePhysicsSha256 === official.modelSha256 && p.officialCheckpointSha256 === official.onnxSha256,
    'exact official learned baseline',
  )
  check(
    (await hash(xml)) === p.physicsSha256 && (await hash(onnx)) === official.onnxSha256,
    'asset digests',
  )
  check(
    p.physicsDt === 0.005 &&
      p.actorDt === 0.02 &&
      p.ball.name === 'foam_ball' &&
      p.ball.massKg === 0.14 &&
      p.ball.radiusM === 0.0889,
    'regulation foam-ball approximate material and timing',
  )
  check(
    p.cue.startSeconds === 0.2 &&
      p.cue.endSeconds === 2.65 &&
      p.cue.durationSeconds === 5 &&
      p.cue.velocityCommand.join() === '0,0.4,0' &&
      p.cue.otherwise.join() === '0,0,0',
    'fixed voluntary defensive cue',
  )
  check(
    p.scenarios.length === 8 &&
      p.perturbations.length === 4 &&
      [...p.scenarios, ...p.perturbations].every(
        (c) =>
          Number.isFinite(c.startX) &&
          c.startX >= 1.2 &&
          c.startX <= 1.8 &&
          Math.abs(c.laneY) <= 0.07 &&
          c.rollSpeed >= 0.7 &&
          c.rollSpeed <= 0.95 &&
          Math.abs(c.initialYaw ?? 0) <= 0.005 &&
          Math.abs(c.leftKnee ?? 0) <= 0.001,
      ),
    'fixed benign passive lane scenarios',
  )
  return p
}
export type FoamResult = {
  time: number
  rootDisplacement: number[]
  ballDisplacement: number[]
  ballFloorContactTicks: number
  ballRobotContactTicks: number
  ballRobotContactGeoms: string[]
  firstBallRobotContactTime: number | null
  ballCrossedPassiveLane: boolean
  supportedSwingCounts: number[]
  finalFootContacts: boolean[]
  minHeight: number
  peakTilt: number
  forceRatio: number
  finalRootSpeed: number
}
export class FoamDefenseWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies = new Map<string, number>()
  readonly ballGeom: number
  private floor: number
  private feet: number[][]
  private qadr: number[]
  private vadr: number[]
  private order: number[]
  private qBall: number
  private vBall: number
  private last = new Float32Array(29)
  private phase = 0
  private ticks = 0
  private prior = [false, false]
  private firstRoot: number[] = []
  private firstBall: number[] = []
  private firstBallVelocity: number[] = []
  private names = new Set<string>()
  private voluntary = false
  private epoch = 0
  private data!: FoamResult
  constructor(
    private engine: Engine,
    xml: string,
    readonly plan: DefenseManifest,
    readonly official: OfficialPolicy,
    private infer: (obs: Float32Array) => Promise<Float32Array>,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const m = this.m,
      jids = official.jointNames.map((n) => engine.mj_name2id(m, 3, n))
    this.qadr = jids.map((i) => m.jnt_qposadr[i])
    this.vadr = jids.map((i) => m.jnt_dofadr[i])
    this.order = Array.from({ length: m.nu }, (_, i) => jids.indexOf(m.actuator_trnid[2 * i]))
    const j = engine.mj_name2id(m, 3, 'foam_ball_free')
    this.qBall = m.jnt_qposadr[j]
    this.vBall = m.jnt_dofadr[j]
    this.ballGeom = engine.mj_name2id(m, 5, 'foam_ball')
    this.floor = engine.mj_name2id(m, 5, 'floor')
    this.feet = ['left', 'right'].map((s) =>
      Array.from({ length: 7 }, (_, i) => engine.mj_name2id(m, 5, s + '_foot' + (i + 1) + '_collision')),
    )
    try {
      check(
        m.nq === 43 &&
          m.nv === 41 &&
          m.nu === 29 &&
          m.neq === 0 &&
          m.opt.timestep === 0.005 &&
          this.qBall === 36 &&
          this.vBall === 35,
        'free G1 and free ball, no equality/attachment',
      )
      check(
        this.ballGeom >= 0 &&
          this.floor >= 0 &&
          m.geom_size[3 * this.ballGeom] === 0.0889 &&
          m.body_mass[m.geom_bodyid[this.ballGeom]] === 0.14,
        'actual foam ball size and mass',
      )
      check(
        Array.from(m.opt.gravity).join() === '0,0,-9.81' && this.feet.flat().every((i) => i >= 0),
        'actual gravity and foot collision geometry',
      )
      check(
        this.order.every((i) => i >= 0) &&
          new Set(this.order).size === 29 &&
          Array.from(m.actuator_forcelimited).every(Boolean),
        'original named force-limited official actuator mapping',
      )
      for (const n of official.visualBodies) {
        const id = engine.mj_name2id(m, 1, n)
        check(id >= 1, 'physical body mapping')
        this.bodies.set(n, id)
      }
      this.reset(plan.scenarios[0], true)
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  get time() {
    return this.ticks * 0.005
  }
  get launchState() {
    return { position: [...this.firstBall], velocity: [...this.firstBallVelocity] }
  }
  get finished() {
    return this.ticks === 1000
  }
  get result() {
    return { ...this.data, ballRobotContactGeoms: [...this.names].sort() }
  }
  get qualified() {
    const r = this.result
    return (
      this.finished &&
      r.ballRobotContactTicks === 0 &&
      r.ballCrossedPassiveLane &&
      r.rootDisplacement[1] > 0.25 &&
      r.supportedSwingCounts.every((n) => n >= 1) &&
      r.minHeight > 0.72 &&
      r.peakTilt < 0.18 &&
      r.forceRatio <= 1.000001 &&
      r.finalFootContacts.every(Boolean) &&
      r.finalRootSpeed < 0.05
    )
  }
  cancelPendingStep() {
    this.epoch++
  }
  reset(c: FoamCase, voluntary: boolean) {
    check(
      [...this.plan.scenarios, ...this.plan.perturbations].some(
        (p) => JSON.stringify(p) === JSON.stringify(c),
      ),
      'only fixed practice scenarios',
    )
    this.epoch++
    this.ticks = 0
    this.phase = 0
    this.last.fill(0)
    this.prior = [false, false]
    this.names.clear()
    this.voluntary = voluntary
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    // Explicit scenario initialization only. Passive predefined lane roll; no
    // position or velocity writes after the first actual policy tick.
    this.d.qpos.set([c.startX, c.laneY, 0.0889], this.qBall)
    this.d.qvel.set([-c.rollSpeed, 0, 0, 0, -c.rollSpeed / 0.0889, 0], this.vBall)
    if (c.initialYaw) {
      this.d.qpos.set([Math.cos(c.initialYaw / 2), 0, 0, Math.sin(c.initialYaw / 2)], 3)
    }
    if (c.leftKnee)
      this.d.qpos[this.qadr[this.official.jointNames.indexOf('left_knee_joint')]] += c.leftKnee
    this.engine.mj_forward(this.m, this.d)
    this.firstRoot = Array.from((this.d.qpos as Float64Array).slice(0, 3))
    this.firstBall = Array.from((this.d.qpos as Float64Array).slice(this.qBall, this.qBall + 3))
    this.firstBallVelocity = Array.from((this.d.qvel as Float64Array).slice(this.vBall, this.vBall + 3))
    this.data = {
      time: 0,
      rootDisplacement: [0, 0, 0],
      ballDisplacement: [0, 0, 0],
      ballFloorContactTicks: 0,
      ballRobotContactTicks: 0,
      ballRobotContactGeoms: [],
      firstBallRobotContactTime: null,
      ballCrossedPassiveLane: false,
      supportedSwingCounts: [0, 0],
      finalFootContacts: [false, false],
      minHeight: 1,
      peakTilt: 0,
      forceRatio: 0,
      finalRootSpeed: 0,
    }
  }
  private contact() {
    const a = [false, false],
      c = this.d.contact,
      body = new Set<string>()
    let onFloor = false
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const k = c.get(i)!
        const g = k.geom1 === this.floor ? k.geom2 : k.geom2 === this.floor ? k.geom1 : -1
        for (let j = 0; j < 2; j++) if (this.feet[j].includes(g)) a[j] = true
        if (k.geom1 === this.ballGeom || k.geom2 === this.ballGeom) {
          const other = k.geom1 === this.ballGeom ? k.geom2 : k.geom1
          if (other === this.floor) onFloor = true
          else if (
            this.m.geom_bodyid[other] > 0 &&
            this.m.geom_bodyid[other] !== this.m.geom_bodyid[this.ballGeom]
          )
            body.add(this.engine.mj_id2name(this.m, 5, other))
        }
        k.delete()
      }
    } finally {
      c.delete()
    }
    return { feet: a, onFloor, body }
  }
  async step() {
    check(!this.finished, 'reset before repeating the completed finite drill')
    const epoch = this.epoch,
      seconds = (this.ticks / 4) * 0.02,
      cmd = (this.voluntary && seconds >= 0.2 && seconds < 2.65 ? [0, 0.4, 0] : [0, 0, 0]).map(
        Math.fround,
      )
    const q = this.d.qpos as Float64Array,
      R = rotation(Array.from(q.slice(3, 7))),
      phase = (this.phase + 0.02 / 0.6) % 1
    const gp =
      Math.hypot(...cmd) < 0.1 ? [0, 0] : [Math.sin(2 * Math.PI * phase), Math.cos(2 * Math.PI * phase)]
    const obs = new Float32Array([
      ...this.d.qvel.slice(3, 6),
      ...local(R, [0, 0, -1]),
      ...cmd,
      ...gp,
      ...this.qadr.map((j, k) => q[j] - Math.fround(this.official.defaultJointPos[k])),
      ...this.vadr.map((j) => this.d.qvel[j]),
      ...this.last,
    ])
    const a = await this.infer(obs)
    if (epoch !== this.epoch) return false
    check(a.length === 29 && a.every(Number.isFinite), 'typed official action')
    this.last = Float32Array.from(a)
    this.phase = phase
    for (let i = 0; i < 29; i++) {
      const j = this.order[i]
      this.d.ctrl[i] = Math.fround(
        Math.fround(this.official.defaultJointPos[j]) +
          Math.fround(Math.fround(this.official.actionScale[j]) * a[j]),
      )
    }
    const r = this.data
    let feet = [false, false]
    for (let i = 0; i < 4; i++) {
      this.engine.mj_step(this.m, this.d)
      this.ticks++
      for (let k = 0; k < 29; k++)
        r.forceRatio = Math.max(
          r.forceRatio,
          Math.abs(this.d.actuator_force[k]) /
            Math.max(
              Math.abs(this.m.actuator_forcerange[k * 2]),
              Math.abs(this.m.actuator_forcerange[k * 2 + 1]),
            ),
        )
      const c = this.contact()
      feet = c.feet
      r.ballFloorContactTicks += Number(c.onFloor)
      if (c.body.size) {
        r.ballRobotContactTicks++
        for (const name of c.body) this.names.add(name)
        if (r.firstBallRobotContactTime === null) r.firstBallRobotContactTime = this.time
      }
      r.ballCrossedPassiveLane ||= q[this.qBall] < -0.25
    }
    for (let j = 0; j < 2; j++) if (this.prior[j] && !feet[j] && feet[1 - j]) r.supportedSwingCounts[j]++
    this.prior = feet
    r.finalFootContacts = feet
    r.peakTilt = Math.max(r.peakTilt, 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5]))))
    r.minHeight = Math.min(r.minHeight, q[2])
    r.rootDisplacement = Array.from(q.slice(0, 3)).map((v, i) => v - this.firstRoot[i])
    r.ballDisplacement = Array.from(q.slice(this.qBall, this.qBall + 3)).map(
      (v, i) => v - this.firstBall[i],
    )
    r.finalRootSpeed = Math.hypot(this.d.qvel[0], this.d.qvel[1])
    r.time = this.time
    check(
      r.minHeight > 0.65 && r.peakTilt < 0.2 && r.forceRatio <= 1.000001,
      'left tested force/balance envelope; reset',
    )
    return true
  }
  dispose() {
    this.epoch++
    this.d.delete()
    this.m.delete()
  }
}
