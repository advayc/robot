/** Benign simulated foam-ball rolling lane + voluntary learned sidestep.
 * The ball's passive initial lane and roll speed are fixed curriculum inputs;
 * no target selection, throwing, tracking, attacking, or hardware commands.
 * After scenario reset only original learned actuator controls are written. */
import type { Engine } from '../../sim/physics'
import { sha256 } from '../../model/locomotion-contract'
import type { OfficialPolicy } from '../learned-g1/world'
import { G1Controller, countSwings, tilt, type Infer } from '../learned-g1/controller'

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
    (await sha256(xml)) === p.physicsSha256 && (await sha256(onnx)) === official.onnxSha256,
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
export class FoamDefenseWorld extends G1Controller {
  readonly ballGeom: number
  private readonly qBall: number
  private readonly vBall: number
  private firstRoot: number[] = []
  private firstBall: number[] = []
  private firstBallVelocity: number[] = []
  private names = new Set<string>()
  private voluntary = false
  private data!: FoamResult
  constructor(
    engine: Engine,
    xml: string,
    readonly plan: DefenseManifest,
    readonly official: OfficialPolicy,
    infer: Infer,
  ) {
    super(engine, xml, official, infer, check)
    const m = this.m
    try {
      this.ballGeom = engine.mj_name2id(m, 5, 'foam_ball')
      const joint = engine.mj_name2id(m, 3, 'foam_ball_free')
      this.qBall = m.jnt_qposadr[joint]
      this.vBall = m.jnt_dofadr[joint]
      check(
        m.nq === 43 &&
          m.nv === 41 &&
          m.neq === 0 &&
          m.opt.timestep === this.modelStep &&
          this.qBall === 36 &&
          this.vBall === 35,
        'free G1 and free ball, no equality/attachment',
      )
      check(
        this.ballGeom >= 0 &&
          m.geom_size[3 * this.ballGeom] === 0.0889 &&
          m.body_mass[m.geom_bodyid[this.ballGeom]] === 0.14,
        'actual foam ball size and mass',
      )
      check(
        Array.from(m.opt.gravity).join() === '0,0,-9.81',
        'actual gravity and foot collision geometry',
      )
      this.reset(plan.scenarios[0], true)
    } catch (e) {
      this.dispose()
      throw e
    }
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
  reset(c: FoamCase, voluntary: boolean) {
    check(
      [...this.plan.scenarios, ...this.plan.perturbations].some(
        (p) => JSON.stringify(p) === JSON.stringify(c),
      ),
      'only fixed practice scenarios',
    )
    this.resetController(c.initialYaw, c.leftKnee)
    this.names.clear()
    this.voluntary = voluntary
    // Explicit scenario initialization only. Passive predefined lane roll; no
    // position or velocity writes after the first actual policy tick.
    this.d.qpos.set([c.startX, c.laneY, 0.0889], this.qBall)
    this.d.qvel.set([-c.rollSpeed, 0, 0, 0, -c.rollSpeed / 0.0889, 0], this.vBall)
    this.engine.mj_forward(this.m, this.d)
    const q = this.d.qpos
    this.firstRoot = Array.from(q.subarray(0, 3))
    this.firstBall = Array.from(q.subarray(this.qBall, this.qBall + 3))
    this.firstBallVelocity = Array.from(this.d.qvel.subarray(this.vBall, this.vBall + 3))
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
  async step() {
    check(!this.finished, 'reset before repeating the completed finite drill')
    const seconds = this.time
    const sidestep = this.voluntary && seconds >= 0.2 && seconds < 2.65
    const sample = this.observe(new Float32Array([0, sidestep ? 0.4 : 0, 0]))
    const action = await this.infer(sample.obs)
    if (!this.apply(sample, action, 'typed official action')) return false
    const r = this.data
    let feet = r.finalFootContacts
    for (let i = 0; i < 4; i++) {
      this.tick(r)
      const c = this.contacts(this.ballGeom)
      feet = c.feet
      r.ballFloorContactTicks += Number(c.ground)
      if (c.hits.length) this.recordHits(c.hits)
      r.ballCrossedPassiveLane ||= this.d.qpos[this.qBall] < -0.25
    }
    countSwings(r.finalFootContacts, feet, r.supportedSwingCounts)
    const { qpos: q, qvel: v } = this.d
    r.finalFootContacts = feet
    r.peakTilt = Math.max(r.peakTilt, tilt(q))
    r.minHeight = Math.min(r.minHeight, q[2])
    r.rootDisplacement = this.firstRoot.map((x, i) => q[i] - x)
    r.ballDisplacement = this.firstBall.map((x, i) => q[this.qBall + i] - x)
    r.finalRootSpeed = Math.hypot(v[0], v[1])
    r.time = this.time
    check(
      r.minHeight > 0.65 && r.peakTilt < 0.2 && r.forceRatio <= 1.000001,
      'left tested force/balance envelope; reset',
    )
    return true
  }
  private recordHits(hits: number[]) {
    const ids = this.m.geom_bodyid
    let touched = false
    for (const geom of hits) {
      if (ids[geom] <= 0 || ids[geom] === ids[this.ballGeom]) continue
      this.names.add(this.engine.mj_id2name(this.m, 5, geom))
      touched = true
    }
    if (touched) {
      this.data.ballRobotContactTicks++
      this.data.firstBallRobotContactTime ??= this.time
    }
  }
}
