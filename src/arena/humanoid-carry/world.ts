import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'

export type CarryPlan = {
  schema: 1
  kind: 'g1-basketball-possession-step-scripted'
  modelSha256: string
  physicsDt: number
  ballRadiusM: number
  ballMassKg: number
  gravity: number[]
  actuatorNames: string[]
  initialQpos: number[]
  initialQvel: number[]
  initialCtrl: number[]
  stages: { stage: string; ticks: number; target: number[] }[]
  expected: {
    ticks: number
    nativeBallAdvanceM: number
    nativePelvisAdvanceM: number
    nativeSwingFootAdvanceM: number
    nativeClearanceM: number
    nativeSupportedSwingS: number
    nativeFinalPadContacts: number
    nativeBothHandsFraction: number
  }
}
const check: (ok: unknown, message: string) => asserts ok = (ok, message) => {
  if (!ok) throw new Error('Possession controller: ' + message)
}
const finite = (x: unknown, n: number): x is number[] =>
  Array.isArray(x) && x.length === n && x.every((v) => typeof v === 'number' && Number.isFinite(v))
const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]))
const near = (a: number, b: number) => Math.abs(a - b) < 1e-10
export async function verifyCarryPlan(raw: unknown, xml: Uint8Array): Promise<CarryPlan> {
  const p = raw as CarryPlan
  check(p?.schema === 1 && p.kind === 'g1-basketball-possession-step-scripted', 'plan identity')
  check(
    p.physicsDt === 0.002 &&
      p.ballRadiusM === 0.12 &&
      p.ballMassKg === 0.62 &&
      p.gravity?.join(',') === '0,0,-9.81',
    'regulation ball and gravity',
  )
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(xml).buffer)
  check(
    Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('') === p.modelSha256,
    'model digest',
  )
  check(
    Array.isArray(p.actuatorNames) &&
      p.actuatorNames.length === 29 &&
      new Set(p.actuatorNames).size === 29,
    'actuator names',
  )
  check(
    finite(p.initialQpos, 43) && finite(p.initialQvel, 41) && finite(p.initialCtrl, 29),
    'finite initial state',
  )
  check(
    Array.isArray(p.stages) &&
      p.stages.length === 13 &&
      p.stages.every(
        (s) =>
          typeof s.stage === 'string' && Number.isInteger(s.ticks) && s.ticks > 0 && finite(s.target, 29),
      ),
    'bounded servo stages',
  )
  check(
    p.stages.reduce((n, s) => n + s.ticks, 0) === 6300 && p.expected?.ticks === 6300,
    'exact 12.6 second duration',
  )
  return p
}
export class CarryWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly dt: number
  private floor: number
  private ball: number
  private hands: number[]
  private feet: number[]
  private wrists: number[]
  private pads: number[][]
  private ticks = 0
  private stage = 0
  private phase = 0
  private previous: number[]
  private roots: number[] = []
  private ballStart: number[] = []
  private startFeet: number[][] = []
  private initialRelative: number[] = []
  private both = 0
  private any = 0
  private contactGap = 0
  private liftStreak = 0
  private longestLift = 0
  telemetry = {
    stage: 'ready',
    hands: 2,
    pads: 8,
    ballAdvance: 0,
    footAdvance: 0,
    pelvisAdvance: 0,
    ballHeight: 0,
    maxRelativeDrift: 0,
    maxLift: 0,
    supportedSeconds: 0,
    maxStanceSlip: 0,
    maxTilt: 0,
    peakForceFraction: 0,
    finalRootSpeed: 0,
    dualContactFraction: 1,
  }
  constructor(
    private engine: Engine,
    xml: string,
    readonly plan: CarryPlan,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    this.dt = this.m.opt.timestep
    const m = this.m,
      geom = (name: string) => engine.mj_name2id(m, 5, name),
      body = (name: string) => engine.mj_name2id(m, 1, name)
    this.floor = geom('floor')
    this.ball = geom('sports_ball')
    this.hands = ['left_rubber_hand_contact', 'right_rubber_hand_contact'].map(geom)
    this.feet = ['left_ankle_roll_link', 'right_ankle_roll_link'].map(body)
    this.wrists = ['left_wrist_yaw_link', 'right_wrist_yaw_link'].map(body)
    this.pads = ['left', 'right'].map((s) =>
      Array.from({ length: 4 }, (_, i) => geom(s + '_contact_' + i)),
    )
    this.previous = plan.initialCtrl.slice()
    try {
      check(
        m.nq === 43 && m.nv === 41 && m.nu === 29 && m.neq === 0 && near(this.dt, 0.002),
        'free robot and free ball dimensions (no equality joints/welds)',
      )
      check(
        [this.floor, this.ball, ...this.hands, ...this.feet, ...this.wrists, ...this.pads.flat()].every(
          (id) => id >= 0,
        ),
        'physical names',
      )
      check(
        near(m.geom_size[this.ball * 3], 0.12) &&
          near(m.body_mass[m.geom_bodyid[this.ball]], 0.62) &&
          Array.from(m.opt.gravity).join(',') === '0,0,-9.81',
        'ball mass/radius and actual gravity',
      )
      for (let i = 0; i < m.nu; i++) {
        check(
          engine.mj_id2name(m, 19, i) === plan.actuatorNames[i] &&
            m.actuator_ctrllimited[i] &&
            m.actuator_forcelimited[i] &&
            m.actuator_gaintype[i] === 0 &&
            m.actuator_biastype[i] === 1,
          'original bounded position servo mapping',
        )
        for (const q of [plan.initialCtrl, ...plan.stages.map((s) => s.target)])
          check(
            q[i] >= m.actuator_ctrlrange[i * 2] - 1e-9 && q[i] <= m.actuator_ctrlrange[i * 2 + 1] + 1e-9,
            'servo target within range',
          )
      }
      this.reset()
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  get time() {
    return this.ticks * this.dt
  }
  get finished() {
    return this.ticks === 6300
  }
  private position(id: number) {
    return Array.from((this.d.xpos as Float64Array).slice(id * 3, id * 3 + 3))
  }
  private relative() {
    const a = this.position(this.wrists[0]),
      b = this.position(this.wrists[1])
    return Array.from((this.d.qpos as Float64Array).slice(36, 39)).map((v, i) => v - (a[i] + b[i]) / 2)
  }
  private contacts() {
    const c = this.d.contact
    const hands = new Set<number>(),
      pads = new Set<number>()
    let ground = false
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const k = c.get(i)!
        const other = (id: number) => (k.geom1 === id ? k.geom2 : k.geom2 === id ? k.geom1 : -1)
        const b = other(this.ball),
          f = other(this.floor)
        if (b === this.floor) ground = true
        if (this.hands.includes(b)) hands.add(b)
        if (this.pads.flat().includes(f)) pads.add(f)
        k.delete()
      }
    } finally {
      c.delete()
    }
    return { hands: hands.size, ground, pads: this.pads.map((g) => g.filter((x) => pads.has(x)).length) }
  }
  reset() {
    // This is the only state initialization site. The explicit settled cradle is
    // the scenario's starting state; no root or ball position/velocity writes
    // are made by step(). Both objects are free under real MuJoCo gravity.
    this.engine.mj_resetData(this.m, this.d)
    this.d.qpos.set(this.plan.initialQpos)
    this.d.qvel.set(this.plan.initialQvel)
    this.d.ctrl.set(this.plan.initialCtrl)
    this.engine.mj_forward(this.m, this.d)
    this.ticks =
      this.stage =
      this.phase =
      this.both =
      this.any =
      this.contactGap =
      this.liftStreak =
      this.longestLift =
        0
    this.previous = this.plan.initialCtrl.slice()
    this.roots = Array.from((this.d.qpos as Float64Array).slice(0, 3))
    this.ballStart = Array.from((this.d.qpos as Float64Array).slice(36, 39))
    this.startFeet = this.feet.map((id) => this.position(id))
    this.initialRelative = this.relative()
    const s = this.contacts()
    check(s.hands === 2 && s.pads.every((n) => n === 4) && !s.ground, 'initial cradle contact')
    this.telemetry = {
      stage: 'ready',
      hands: s.hands,
      pads: 8,
      ballAdvance: 0,
      footAdvance: 0,
      pelvisAdvance: 0,
      ballHeight: this.d.qpos[38],
      maxRelativeDrift: 0,
      maxLift: 0,
      supportedSeconds: 0,
      maxStanceSlip: 0,
      maxTilt: 0,
      peakForceFraction: 0,
      finalRootSpeed: 0,
      dualContactFraction: 1,
    }
  }
  step() {
    check(!this.finished, 'reset before another possession step')
    const s = this.plan.stages[this.stage],
      t = ++this.phase / s.ticks,
      b = t * t * t * (10 + t * (-15 + 6 * t))
    for (let i = 0; i < 29; i++) this.d.ctrl[i] = this.previous[i] + (s.target[i] - this.previous[i]) * b
    // Only servo setpoints; dynamics own all body and ball state.
    this.engine.mj_step(this.m, this.d)
    this.ticks++
    const c = this.contacts(),
      q = this.d.qpos,
      r = this.telemetry
    this.both += Number(c.hands === 2)
    this.any += Number(c.hands > 0)
    this.contactGap = c.hands === 0 ? this.contactGap + 1 : 0
    r.stage = s.stage
    r.hands = c.hands
    r.pads = c.pads[0] + c.pads[1]
    r.ballHeight = q[38]
    r.ballAdvance = q[36] - this.ballStart[0]
    r.pelvisAdvance = q[0] - this.roots[0]
    r.footAdvance = this.position(this.feet[1])[0] - this.startFeet[1][0]
    r.maxRelativeDrift = Math.max(r.maxRelativeDrift, dist(this.relative(), this.initialRelative))
    r.maxTilt = Math.max(r.maxTilt, 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5]))))
    r.finalRootSpeed = Math.hypot(...this.d.qvel.slice(0, 3))
    r.dualContactFraction = this.both / this.ticks
    for (let i = 0; i < 29; i++)
      r.peakForceFraction = Math.max(
        r.peakForceFraction,
        Math.abs(this.d.actuator_force[i]) /
          Math.max(
            Math.abs(this.m.actuator_forcerange[i * 2]),
            Math.abs(this.m.actuator_forcerange[i * 2 + 1]),
          ),
      )
    check(
      !c.ground &&
        r.maxRelativeDrift < 0.025 &&
        this.contactGap <= 3 &&
        q[2] > 0.68 &&
        r.maxTilt < 0.18 &&
        r.peakForceFraction <= 1.000001 &&
        r.pads > 0,
      'left tested physical possession envelope; reset required',
    )
    if (s.stage.startsWith('swing')) {
      check(c.pads[0] > 0, 'stance foot lost support')
      const clearance = Math.min(
        ...this.pads[1].map((id) => this.d.geom_xpos[id * 3 + 2] - this.m.geom_size[id * 3]),
      )
      r.maxLift = Math.max(r.maxLift, clearance)
      r.maxStanceSlip = Math.max(
        r.maxStanceSlip,
        dist(this.position(this.feet[0]).slice(0, 2), this.startFeet[0].slice(0, 2)),
      )
      check(r.maxStanceSlip < 0.02, 'stance foot slipped during swing')
      this.liftStreak = c.pads[1] === 0 && clearance > 0.004 ? this.liftStreak + 1 : 0
      this.longestLift = Math.max(this.longestLift, this.liftStreak)
      r.supportedSeconds = this.longestLift * this.dt
    }
    if (this.phase === s.ticks) {
      this.previous = s.target.slice()
      this.phase = 0
      this.stage++
    }
    if (this.finished) {
      check(
        c.pads.every((n) => n === 4) &&
          c.hands === 2 &&
          r.ballAdvance > 0.012 &&
          r.pelvisAdvance > 0.012 &&
          r.footAdvance > 0.04 &&
          r.maxLift > 0.012 &&
          r.supportedSeconds > 0.18 &&
          r.dualContactFraction >= 0.99 &&
          this.any / this.ticks === 1 &&
          r.finalRootSpeed < 0.01,
        'completed but strict recovery/contact validation failed',
      )
      r.stage = 'recovered'
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
