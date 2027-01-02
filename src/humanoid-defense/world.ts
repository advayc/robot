import type { Engine } from '../sim/physics'
import type { MjModel, MjData } from '@mujoco/mujoco'
import { validateG1Spec, withinG1ForceLimits, type G1Spec } from '../embodiments/g1'
const DT = 0.002
type Phase = 'guard' | 'release' | 'recover'
export type State = 'standing' | 'guard' | 'ready' | 'release' | 'contacted' | 'recover' | 'done'
export type Metrics = {
  heights: number[]
  tilts: number[]
  padContacts: number[]
  footContacts: number[]
}
export type PhaseResult = {
  name: string
  steps: number
  seconds: number
  end: Metrics
  peakTilt: number[]
  minHeight: number[]
  minFeet: number[]
  contactGeometries?: string[]
  firstHandContact?: { geom: string; step: number; releaseSeconds: number }
  ballEnd?: number[]
}
const near = (x: number, y: number) => Math.abs(x - y) < 1e-5 * Math.max(1, Math.abs(x), Math.abs(y))
const blend = (t: number) => t * t * t * (10 + t * (-15 + 6 * t))
export function guardTargets(s: G1Spec) {
  const pose = s.squat.slice()
  pose[15] = pose[22] = -1.2
  pose[18] = pose[25] = 1.0
  return pose
}
export async function sha(bytes: Uint8Array) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
}

export function pairedServosMatch(engine: Engine, m: MjModel, spec: G1Spec, targets: number[][]) {
  const {
    actuator_trnid,
    jnt_qposadr,
    jnt_dofadr,
    actuator_trntype,
    jnt_type,
    actuator_gaintype,
    actuator_biastype,
    actuator_ctrllimited,
    actuator_forcelimited,
    actuator_ctrlrange,
    actuator_forcerange,
    actuator_gainprm,
    actuator_biasprm,
  } = m
  for (let i = 0; i < 58; i++) {
    const n = i % 29,
      p = i < 29 ? 'a_' : 'b_',
      j = actuator_trnid[i * 2],
      qoff = i < 29 ? 0 : 36,
      voff = i < 29 ? 0 : 35
    if (
      engine.mj_id2name(m, 3, j) !== p + spec.jointNames[n] ||
      engine.mj_id2name(m, 19, i) !== p + spec.actuatorNames[n] ||
      jnt_qposadr[j] !== qoff + spec.qposIndices[n] ||
      jnt_dofadr[j] !== voff + spec.dofIndices[n] ||
      actuator_trntype[i] !== 0 ||
      jnt_type[j] !== 3 ||
      actuator_gaintype[i] !== 0 ||
      actuator_biastype[i] !== 1 ||
      !actuator_ctrllimited[i] ||
      !actuator_forcelimited[i] ||
      !near(actuator_ctrlrange[i * 2], spec.controlMin[n]) ||
      !near(actuator_ctrlrange[i * 2 + 1], spec.controlMax[n]) ||
      !near(actuator_forcerange[i * 2], spec.forceMin[n]) ||
      !near(actuator_forcerange[i * 2 + 1], spec.forceMax[n]) ||
      !near(actuator_gainprm[i * 10], spec.kp[n]) ||
      !near(actuator_biasprm[i * 10 + 1], -spec.kp[n]) ||
      !near(actuator_biasprm[i * 10 + 2], -spec.kd[n]) ||
      targets.some((q) => q[i] < spec.controlMin[n] || q[i] > spec.controlMax[n])
    )
      return false
  }
  return true
}

export class PairedDefenseWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly spec: G1Spec
  readonly bodies = new Map<string, number>()
  readonly padGroups: Set<number>[] = []
  readonly floor: number
  readonly ballGeom: number
  readonly holdId: number
  readonly hands = new Map<number, string>()
  readonly home: number[]
  readonly guard: number[]
  private current: State = 'standing'
  private phase: Phase | null = null
  private steps = 0
  private phaseSteps = 0
  private from: number[] = []
  private peakTilt = [0, 0]
  private minHeight = [2, 2]
  private minFeet = [2, 2]
  private contacts = new Set<string>()
  private firstHand: PhaseResult['firstHandContact']
  private results: PhaseResult[] = []
  private latest!: Metrics
  constructor(
    private engine: Engine,
    xml: string,
    raw: G1Spec,
  ) {
    const spec = (this.spec = validateG1Spec(raw))
    this.home = [...spec.home, ...spec.home]
    this.guard = [...guardTargets(spec), ...guardTargets(spec)]
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    try {
      const m = this.m
      if (
        m.nq !== 79 ||
        m.nv !== 76 ||
        m.nu !== 58 ||
        m.nkey !== 1 ||
        m.neq !== 1 ||
        !near(m.opt.timestep, DT)
      )
        throw Error('Unexpected paired G1 state dimensions.')
      if (!pairedServosMatch(engine, m, spec, [this.guard]))
        throw Error('Original G1 position-servo contract mismatch.')
      for (const prefix of ['a_', 'b_']) {
        for (const n of spec.renderedBodies) {
          const id = engine.mj_name2id(m, 1, prefix + n)
          if (id < 1) throw Error('Missing official mapped G1 link.')
          this.bodies.set(prefix + n, id)
        }
        for (const side of ['left', 'right'] as const) {
          const group = new Set(spec.footGroups[side].map((n) => engine.mj_name2id(m, 5, prefix + n)))
          const hand = prefix + side + '_rubber_hand_contact',
            handId = engine.mj_name2id(m, 5, hand)
          if (group.size !== 4 || group.has(-1) || handId < 0)
            throw Error('Missing physical contact geom.')
          this.padGroups.push(group)
          this.hands.set(handId, hand)
        }
      }
      this.floor = engine.mj_name2id(m, 5, 'floor')
      this.ballGeom = engine.mj_name2id(m, 5, 'practice_ball')
      this.holdId = engine.mj_name2id(m, 17, 'hold_practice_ball')
      if (this.bodies.size !== 60 || this.floor < 0 || this.ballGeom < 0 || this.holdId < 0)
        throw Error('Missing court model references.')
      this.reset()
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  get state() {
    return this.current
  }
  get active() {
    return this.phase !== null
  }
  get time() {
    return this.steps * DT
  }
  get metrics() {
    return this.latest
  }
  get ball() {
    return Array.from(this.d.qpos.slice(72, 75)) as [number, number, number]
  }
  get handContact() {
    return this.firstHand
  }
  get contactNames() {
    return [...this.contacts].sort()
  }
  get phaseResults() {
    return [...this.results]
  }
  get finished() {
    return this.current === 'done'
  }
  private collect(recordBall: boolean): Metrics {
    const pads = new Set<number>(),
      contacts = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const c = contacts.get(i)!
        const a = c.geom[0],
          b = c.geom[1],
          touch = c.dist <= 0
        c.delete()
        if (!touch) continue
        if (a === this.floor) pads.add(b)
        if (b === this.floor) pads.add(a)
        if (recordBall && (a === this.ballGeom || b === this.ballGeom)) {
          const other = a === this.ballGeom ? b : a
          const name = this.engine.mj_id2name(this.m, 5, other)
          this.contacts.add(name)
          if (this.hands.has(other) && !this.firstHand)
            this.firstHand = {
              geom: this.hands.get(other)!,
              step: this.phaseSteps,
              releaseSeconds: this.phaseSteps * DT,
            }
        }
      }
    } finally {
      contacts.delete()
    }
    const qpos = this.d.qpos
    const heights = [qpos[2], qpos[38]]
    const tilts = [0, 36].map((q) => 2 * Math.asin(Math.min(1, Math.hypot(qpos[q + 4], qpos[q + 5]))))
    const padContacts = [0, 2].map((i) =>
      this.padGroups.slice(i, i + 2).reduce((n, g) => n + [...g].filter((id) => pads.has(id)).length, 0),
    )
    const footContacts = [0, 2].map(
      (i) => this.padGroups.slice(i, i + 2).filter((g) => [...g].some((id) => pads.has(id))).length,
    )
    return { heights, tilts, padContacts, footContacts }
  }
  private phys(target: number[], recordBall = false) {
    this.d.ctrl.set(target)
    this.engine.mj_step(this.m, this.d)
    this.steps++
    this.phaseSteps++
    if (
      !this.d.qpos.every(Number.isFinite) ||
      !this.d.qvel.every(Number.isFinite) ||
      !near(this.d.time, this.steps * DT)
    )
      throw Error('Humanoid solver invalid; reset the trial.')
    if (!withinG1ForceLimits(this.d.actuator_force, this.spec, 58))
      throw Error('Original actuator force bound exceeded.')
    this.latest = this.collect(recordBall)
    for (let j = 0; j < 2; j++) {
      this.peakTilt[j] = Math.max(this.peakTilt[j], this.latest.tilts[j])
      this.minHeight[j] = Math.min(this.minHeight[j], this.latest.heights[j])
      this.minFeet[j] = Math.min(this.minFeet[j], this.latest.footContacts[j])
      if (this.latest.tilts[j] > 0.16 || this.latest.heights[j] < 0.65 || this.latest.footContacts[j] < 2)
        throw Error('Defensive stance lost the validated support envelope. Reset.')
    }
  }
  private phaseReset() {
    this.phaseSteps = 0
    this.peakTilt = [0, 0]
    this.minHeight = [2, 2]
    this.minFeet = [2, 2]
  }
  private complete(name: string) {
    const warning = this.d.warning
    for (let i = 0; i < warning.size(); i++)
      if (warning.get(i)!.number > 0) throw Error('MuJoCo warning; trial invalid.')
    if (this.latest.padContacts.some((v) => v < 6))
      throw Error('Both players did not settle with physical foot pads.')
    const result: PhaseResult = {
      name,
      steps: this.phaseSteps,
      seconds: this.phaseSteps * DT,
      end: this.latest,
      peakTilt: [...this.peakTilt],
      minHeight: [...this.minHeight],
      minFeet: [...this.minFeet],
    }
    if (name === 'release') {
      result.contactGeometries = this.contactNames
      result.firstHandContact = this.firstHand
      result.ballEnd = this.ball
    }
    this.results.push(result)
  }
  reset() {
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    this.steps = 0
    this.phase = null
    this.current = 'standing'
    this.contacts.clear()
    this.firstHand = undefined
    this.results = []
    this.phaseReset()
    for (let i = 0; i < 1500; i++) this.phys(this.home)
    this.complete('settle')
    this.phaseReset()
  }
  begin(phase: Phase) {
    if (
      this.active ||
      (phase === 'guard' && this.state !== 'standing') ||
      (phase === 'release' && this.state !== 'ready') ||
      (phase === 'recover' && this.state !== 'contacted')
    )
      throw Error('Run the drill in order: guard, release, recover.')
    this.phase = phase
    this.current = phase
    this.phaseReset()
    this.from =
      phase === 'recover'
        ? this.guard.slice()
        : [...this.d.qpos.slice(7, 36), ...this.d.qpos.slice(43, 72)]
    if (phase === 'release') this.d.eq_active[this.holdId] = 0
  }
  step() {
    if (!this.phase) return
    const phase = this.phase,
      to = phase === 'recover' ? this.home : this.guard,
      n = phase === 'release' ? 1000 : 1500
    const t = blend(Math.min(1, (this.phaseSteps + 1) / 750))
    this.phys(
      phase === 'release' ? to : this.from.map((x, i) => x + (to[i] - x) * t),
      phase === 'release',
    )
    if (this.phaseSteps >= n) {
      this.complete(phase)
      this.phase = null
      this.current = phase === 'guard' ? 'ready' : phase === 'release' ? 'contacted' : 'done'
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
