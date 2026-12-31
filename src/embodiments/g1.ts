import type { Engine } from '../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import type { PoseTarget } from './go2'
import {
  validateG1StepPlan,
  validateG1TwoStepPlan,
  mirrorG1Target,
  type G1StepPlan,
  type G1TwoStepPlan,
  type SwingSide,
} from './g1-step'

export interface G1Spec {
  schema: 1
  id: 'g1'
  name: string
  sourceRevision: string
  xmlSha256: string
  glbSha256: string
  scriptedStepSha256?: string
  scriptedChainSha256?: string
  visualTriangles: number
  nq: 36
  nv: 35
  nu: 29
  timestep: number
  jointNames: string[]
  actuatorNames: string[]
  qposIndices: number[]
  dofIndices: number[]
  jointMin: number[]
  jointMax: number[]
  controlMin: number[]
  controlMax: number[]
  forceMin: number[]
  forceMax: number[]
  home: number[]
  squat: number[]
  kp: number[]
  kd: number[]
  renderedBodies: string[]
  footGroups: Record<'left' | 'right', string[]>
}

const expects: (condition: unknown, detail: string) => asserts condition = (condition, detail) => {
  if (!condition) throw new Error('Incompatible G1 embodiment: ' + detail)
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b))
const names = (a: unknown, length: number): a is string[] =>
  Array.isArray(a) &&
  a.length === length &&
  a.every((x) => typeof x === 'string' && !!x) &&
  new Set(a).size === length
const finite = (a: unknown, length: number): a is number[] =>
  Array.isArray(a) && a.length === length && a.every((x) => typeof x === 'number' && Number.isFinite(x))

export function withinG1ForceLimits(force: ArrayLike<number>, spec: G1Spec, count: 29 | 58) {
  if (force.length !== count) return false
  for (let i = 0; i < count; i++) {
    const f = force[i],
      j = i % 29
    if (!Number.isFinite(f) || !(f >= spec.forceMin[j] - 0.001 && f <= spec.forceMax[j] + 0.001))
      return false
  }
  return true
}

export function validateG1Spec(raw: unknown): G1Spec {
  expects(raw && typeof raw === 'object', 'manifest object')
  const s = raw as G1Spec
  expects(
    s.schema === 1 &&
      s.id === 'g1' &&
      s.name === 'Unitree G1' &&
      s.nq === 36 &&
      s.nv === 35 &&
      s.nu === 29,
    'identity and state dimensions',
  )
  expects(
    s.timestep === 0.002 && s.visualTriangles === 393270,
    'physics timestep and full visual geometry',
  )
  expects(
    /^[0-9a-f]{40}$/.test(s.sourceRevision) &&
      /^[0-9a-f]{64}$/.test(s.xmlSha256) &&
      /^[0-9a-f]{64}$/.test(s.glbSha256),
    'asset provenance',
  )
  if (s.scriptedStepSha256 !== undefined)
    expects(/^[0-9a-f]{64}$/.test(s.scriptedStepSha256), 'step digest')
  if (s.scriptedChainSha256 !== undefined)
    expects(/^[0-9a-f]{64}$/.test(s.scriptedChainSha256), 'two-step digest')
  expects(
    names(s.jointNames, 29) && names(s.actuatorNames, 29) && names(s.renderedBodies, 30),
    'named mappings',
  )
  expects(
    s.footGroups &&
      names(s.footGroups.left, 4) &&
      names(s.footGroups.right, 4) &&
      new Set([...s.footGroups.left, ...s.footGroups.right]).size === 8,
    'eight original contact pads',
  )
  for (const key of [
    'qposIndices',
    'dofIndices',
    'jointMin',
    'jointMax',
    'controlMin',
    'controlMax',
    'forceMin',
    'forceMax',
    'home',
    'squat',
    'kp',
    'kd',
  ] as const)
    expects(finite(s[key], 29), key)
  expects(
    new Set(s.qposIndices).size === 29 && new Set(s.dofIndices).size === 29,
    'unique joint addresses',
  )
  for (let i = 0; i < s.nu; i++) {
    expects(
      Number.isInteger(s.qposIndices[i]) && s.qposIndices[i] >= 7 && s.qposIndices[i] < s.nq,
      'position address',
    )
    expects(
      Number.isInteger(s.dofIndices[i]) && s.dofIndices[i] >= 6 && s.dofIndices[i] < s.nv,
      'velocity address',
    )
    expects(
      s.jointMin[i] < s.jointMax[i] &&
        s.controlMin[i] >= s.jointMin[i] - 1e-5 &&
        s.controlMax[i] <= s.jointMax[i] + 1e-5 &&
        s.controlMin[i] < s.controlMax[i],
      'position ranges',
    )
    expects(
      s.forceMin[i] < 0 && s.forceMax[i] > 0 && s.forceMin[i] >= -150 && s.forceMax[i] <= 150,
      'force ranges',
    )
    expects(
      s.home[i] >= s.controlMin[i] &&
        s.home[i] <= s.controlMax[i] &&
        s.squat[i] >= s.controlMin[i] &&
        s.squat[i] <= s.controlMax[i],
      'pose setpoints',
    )
    expects(s.kp[i] > 0 && s.kp[i] <= 500 && s.kd[i] > 0 && s.kd[i] < 100, 'original servo gains')
  }
  return s
}

function verifyServos(engine: Engine, m: MjModel, spec: G1Spec) {
  const {
    actuator_trnid,
    actuator_trntype,
    jnt_type,
    actuator_gaintype,
    actuator_biastype,
    jnt_qposadr,
    jnt_dofadr,
    jnt_limited,
    actuator_ctrllimited,
    actuator_forcelimited,
    jnt_range,
    actuator_ctrlrange,
    actuator_forcerange,
    actuator_gainprm,
    actuator_biasprm,
    actuator_gear,
  } = m
  for (let i = 0; i < m.nu; i++) {
    const j = actuator_trnid[i * 2]
    expects(
      actuator_trntype[i] === 0 &&
        jnt_type[j] === 3 &&
        actuator_gaintype[i] === 0 &&
        actuator_biastype[i] === 1,
      'position servo type',
    )
    expects(
      engine.mj_id2name(m, 3, j) === spec.jointNames[i] &&
        engine.mj_id2name(m, 19, i) === spec.actuatorNames[i],
      'joint/actuator order',
    )
    expects(
      jnt_qposadr[j] === spec.qposIndices[i] && jnt_dofadr[j] === spec.dofIndices[i],
      'joint indices',
    )
    expects(jnt_limited[j] && actuator_ctrllimited[i] && actuator_forcelimited[i], 'physical limits')
    expects(
      near(jnt_range[j * 2], spec.jointMin[i]) && near(jnt_range[j * 2 + 1], spec.jointMax[i]),
      'joint limits',
    )
    expects(
      near(actuator_ctrlrange[i * 2], spec.controlMin[i]) &&
        near(actuator_ctrlrange[i * 2 + 1], spec.controlMax[i]),
      'control limits',
    )
    expects(
      near(actuator_forcerange[i * 2], spec.forceMin[i]) &&
        near(actuator_forcerange[i * 2 + 1], spec.forceMax[i]),
      'force limits',
    )
    expects(
      near(actuator_gainprm[i * 10], spec.kp[i]) &&
        near(actuator_biasprm[i * 10 + 1], -spec.kp[i]) &&
        near(actuator_biasprm[i * 10 + 2], -spec.kd[i]),
      'original gains',
    )
    expects(
      near(actuator_gear[i * 6], 1) &&
        actuator_gear.subarray(i * 6 + 1, i * 6 + 6).every((v: number) => v === 0),
      'gear mapping',
    )
  }
}

/** Original position servos: no custom torques, joint teleportation, or hardware path. */
export class G1World {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies = new Map<string, number>()
  readonly feet = new Set<number>()
  readonly groups: Set<number>[] = []
  readonly targets: Float64Array
  readonly dt: number
  readonly floorId: number
  readonly spec: G1Spec
  private ticks = 0
  private stepped = false
  stepTelemetry?: {
    stage: string
    side: SwingSide
    stepIndex: number
    stepCount: number
    totalRootAdvance: number
    swingClearance: number
    rootAdvance: number
    footAdvance: number
    supportedLiftSeconds: number
    peakTilt: number
  }
  constructor(
    private engine: Engine,
    xml: string,
    spec: G1Spec,
  ) {
    this.spec = validateG1Spec(spec)
    const m = (this.m = engine.MjModel.from_xml_string(xml))
    this.d = new engine.MjData(m)
    this.dt = m.opt.timestep
    this.targets = new Float64Array(spec.home)
    try {
      expects(
        m.nq === spec.nq &&
          m.nv === spec.nv &&
          m.nu === spec.nu &&
          m.nkey === 1 &&
          near(this.dt, spec.timestep),
        'actual model dimensions',
      )
      verifyServos(engine, m, spec)
      for (const name of spec.renderedBodies) {
        const i = engine.mj_name2id(m, 1, name)
        expects(i > 0, 'rendered body ' + name)
        this.bodies.set(name, i)
      }
      this.floorId = engine.mj_name2id(m, 5, 'floor')
      expects(this.floorId >= 0, 'floor')
      for (const side of ['left', 'right'] as const) {
        const group = new Set(spec.footGroups[side].map((name) => engine.mj_name2id(m, 5, name)))
        expects(group.size === 4 && !group.has(-1), 'contact pads')
        for (const id of group) {
          expects(!this.feet.has(id), 'unique pad geometry')
          this.feet.add(id)
        }
        this.groups.push(group)
      }
      this.reset()
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  get time() {
    return this.ticks * this.dt
  }
  get pose() {
    const [x, y, z, , a, b] = this.d.qpos as Float64Array
    return { x, y, z, tilt: 2 * Math.asin(Math.min(1, Math.hypot(a, b))) }
  }
  get joints(): number[] {
    const qpos = this.d.qpos
    return this.spec.qposIndices.map((i) => qpos[i])
  }
  private get pads() {
    const pads = new Set<number>()
    const contacts = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const c = contacts.get(i)!
        if (c.geom1 === this.floorId && this.feet.has(c.geom2)) pads.add(c.geom2)
        if (c.geom2 === this.floorId && this.feet.has(c.geom1)) pads.add(c.geom1)
        c.delete()
      }
    } finally {
      contacts.delete()
    }
    return pads
  }
  get footContacts() {
    const pads = this.pads
    return this.groups.filter((group) => [...group].some((id) => pads.has(id))).length
  }
  get padContacts() {
    return this.pads.size
  }
  reset() {
    this.stepped = false
    this.stepTelemetry = undefined
    const s = this.spec
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    for (let i = 0, qpos = this.d.qpos, ctrl = this.d.ctrl; i < s.nu; i++)
      expects(near(qpos[s.qposIndices[i]], s.home[i]) && near(ctrl[i], s.home[i]), 'home keyframe')
    for (let i = 0; i < Math.round(3 / this.dt); i++) this.step(s.home)
    this.ticks = 0
    expects(
      this.pose.z > 0.75 && this.pose.tilt < 0.1 && this.footContacts === 2 && this.padContacts === 8,
      'settled standing pose',
    )
  }
  step(target: ArrayLike<number>) {
    const s = this.spec
    expects(target.length === s.nu, 'target dimensions')
    for (let i = 0; i < s.nu; i++) {
      const q = target[i]
      expects(
        Number.isFinite(q) && q >= s.controlMin[i] && q <= s.controlMax[i],
        'position target outside control range',
      )
    }
    this.targets.set(target)
    this.d.ctrl.set(target)
    const before = this.d.time
    this.engine.mj_step(this.m, this.d)
    this.ticks++
    if (
      !this.d.qpos.every(Number.isFinite) ||
      !this.d.qvel.every(Number.isFinite) ||
      !near(this.d.time, before + this.dt)
    )
      throw new Error('G1 physics diverged or reset. Reset the model.')
    expects(withinG1ForceLimits(this.d.actuator_force, s, s.nu), 'applied force outside original bound')
    const pose = this.pose
    if (pose.z < 0.65 || pose.tilt > 0.45) throw new Error('G1 lost upright balance. Reset the model.')
  }
  *scriptedStep(raw: G1StepPlan, side: SwingSide) {
    const plan = validateG1StepPlan(raw, this.spec)
    this.beginScripted(side)
    yield* this.executeSupportedStep(
      plan.stages,
      side,
      side === 'left',
      this.spec.home,
      1,
      1,
      this.pose.x,
    )
  }
  *scriptedTwoSteps(rawFirst: G1StepPlan, rawChain: G1TwoStepPlan, side: SwingSide) {
    const first = validateG1StepPlan(rawFirst, this.spec)
    const plan = validateG1TwoStepPlan(rawChain, this.spec, first)
    this.beginScripted(side)
    const initial = this.pose
    const mirrored = side === 'left'
    const other: SwingSide = mirrored ? 'right' : 'left'
    yield* this.executeSupportedStep(first.stages, side, mirrored, this.spec.home, 1, 2, initial.x)
    // Do not reset or teleport at the boundary. Confirm that the actual dynamic
    // state is the physically validated recovered first-step configuration.
    this.checkChainBoundary(plan, mirrored)
    const previous = mirrored
      ? mirrorG1Target(plan.secondInitialControls, this.spec.actuatorNames)
      : plan.secondInitialControls
    yield* this.executeSupportedStep(plan.secondStages, other, mirrored, previous, 2, 2, initial.x)
    if (
      this.pose.x - initial.x < 0.07 ||
      Math.abs(this.pose.y - initial.y) > 0.045 ||
      this.padContacts !== 8 ||
      Math.abs(this.time - 17.46) > 1e-8
    )
      throw new Error('G1 did not complete the verified two-step recovery. Reset the model.')
  }
  private beginScripted(side: SwingSide) {
    expects(side === 'left' || side === 'right', 'swing side')
    expects(
      !this.stepped &&
        this.time === 0 &&
        this.padContacts === 8 &&
        this.pose.tilt < 0.05 &&
        this.pose.z > 0.78 &&
        this.pose.z < 0.81 &&
        Math.hypot(...Array.from((this.d.qvel as Float64Array).slice(0, 6))) < 0.08,
      'reset to verified standing before a scripted step',
    )
    this.stepped = true
  }
  private checkChainBoundary(plan: G1TwoStepPlan, mirrored: boolean) {
    const nominal = plan.nominalBoundaryQpos
    const q = this.d.qpos as Float64Array
    expects(
      Math.abs(this.time - plan.boundaryTime) < 1e-8 &&
        this.padContacts === 8 &&
        this.pose.tilt < 0.06 &&
        Math.hypot(...Array.from((this.d.qvel as Float64Array).slice(0, 6))) < 0.08,
      'two-step boundary must be settled on both feet',
    )
    expects(
      Math.hypot(q[0] - nominal[0], q[1] - (mirrored ? -nominal[1] : nominal[1]), q[2] - nominal[2]) <
        0.015,
      'two-step boundary base displacement',
    )
    const joints = this.spec.qposIndices.map((i) => nominal[i])
    const expected = mirrored ? mirrorG1Target(joints, this.spec.actuatorNames) : joints
    expects(
      this.joints.every((x, i) => Math.abs(x - expected[i]) < 0.05),
      'two-step boundary joint posture',
    )
    const controls = mirrored
      ? mirrorG1Target(plan.secondInitialControls, this.spec.actuatorNames)
      : plan.secondInitialControls
    expects(
      controls.every((x, i) => Math.abs(x - this.targets[i]) < 1e-7),
      'two-step boundary continuous controls',
    )
    for (const side of ['left', 'right'] as const) {
      const name = side + '_ankle_roll_link'
      const body = this.bodies.get(name)!
      const other = side === 'left' ? 'right' : 'left'
      const target = plan.nominalBoundaryFeet[mirrored ? other : side]
      const foot = Array.from((this.d.xpos as Float64Array).slice(3 * body, 3 * body + 3))
      expects(
        Math.hypot(
          foot[0] - target[0],
          foot[1] - (mirrored ? -target[1] : target[1]),
          foot[2] - target[2],
        ) < 0.025,
        'two-step boundary foot placement',
      )
    }
  }
  private *executeSupportedStep(
    stages: G1StepPlan['stages'],
    side: SwingSide,
    mirrored: boolean,
    initialControls: number[],
    stepIndex: number,
    stepCount: number,
    totalStartX: number,
  ) {
    const swing = side === 'left' ? 0 : 1
    const stance = 1 - swing
    const footIds = ['left_ankle_roll_link', 'right_ankle_roll_link'].map((name) =>
      this.bodies.get(name)!,
    )
    expects(
      footIds.every((id) => Number.isInteger(id)),
      'named feet',
    )
    const footPosition = (i: number) =>
      Array.from((this.d.xpos as Float64Array).slice(3 * footIds[i], 3 * footIds[i] + 3))
    const initialFeet = [footPosition(0), footPosition(1)]
    const initialRoot = this.pose
    let previous = initialControls.slice()
    let consecutiveLift = 0
    let longestLift = 0
    let maxClearance = 0
    let lifted = false
    let planted = false
    let peakTilt = 0
    let maxStanceSlip = 0
    for (const stage of stages) {
      const target = mirrored ? mirrorG1Target(stage.target, this.spec.actuatorNames) : stage.target
      for (let i = 1; i <= stage.steps; i++) {
        const t = i / stage.steps,
          b = t * t * t * (10 + t * (-15 + 6 * t))
        this.step(previous.map((q, j) => q + (target[j] - q) * b))
        const pose = this.pose
        peakTilt = Math.max(peakTilt, pose.tilt)
        if (pose.tilt > 0.18 || pose.z < 0.68)
          throw new Error('G1 scripted step left its tested balance envelope. Reset.')
        const pads = this.pads
        if (pads.size === 0) throw new Error('G1 lost both foot contacts. Reset.')
        const has = (g: number) => [...this.groups[g]].some((id) => pads.has(id))
        const swingPhase = stage.name === 'swing-lift' || stage.name === 'swing-plant'
        const clearance = Math.min(
          ...[...this.groups[swing]].map((id) => this.d.geom_xpos[id * 3 + 2] - this.m.geom_size[id * 3]),
        )
        if (swingPhase) {
          if (!has(stance)) throw new Error('G1 stance foot lost support during swing. Reset.')
          maxClearance = Math.max(maxClearance, clearance)
          const stancePosition = footPosition(stance)
          maxStanceSlip = Math.max(
            maxStanceSlip,
            Math.hypot(
              stancePosition[0] - initialFeet[stance][0],
              stancePosition[1] - initialFeet[stance][1],
            ),
          )
          if (maxStanceSlip > 0.03)
            throw new Error('G1 stance slipped outside the tested envelope. Reset.')
          if (!has(swing) && clearance > 0.004) {
            lifted = true
            longestLift = Math.max(longestLift, ++consecutiveLift)
          } else consecutiveLift = 0
          if (lifted && has(swing)) planted = true
        }
        this.stepTelemetry = {
          stage: stage.name,
          side,
          stepIndex,
          stepCount,
          totalRootAdvance: pose.x - totalStartX,
          swingClearance: maxClearance,
          rootAdvance: pose.x - initialRoot.x,
          footAdvance: footPosition(swing)[0] - initialFeet[swing][0],
          supportedLiftSeconds: longestLift * this.dt,
          peakTilt,
        }
        yield
      }
      previous = target.slice()
    }
    const end = this.stepTelemetry!
    const pads = this.pads
    const grounded = this.groups.every((group) => [...group].filter((id) => pads.has(id)).length >= 3)
    if (
      !lifted ||
      !planted ||
      end.swingClearance < 0.012 ||
      end.supportedLiftSeconds < 0.1 ||
      end.footAdvance < 0.045 ||
      end.rootAdvance < 0.012 ||
      !grounded ||
      this.pose.tilt > 0.06 ||
      Math.hypot(...Array.from((this.d.qvel as Float64Array).slice(0, 6))) > 0.08
    )
      throw new Error('G1 did not complete the verified one-step recovery. Reset the model.')
  }
  *move(target: PoseTarget) {
    expects(!this.stepped, 'reset after a scripted step before another pose test')
    const from = this.joints
    const to = this.spec[target === 'stand' ? 'home' : 'squat']
    const duration = Math.round(3 / this.dt)
    const ramp = Math.round(1.5 / this.dt)
    for (let i = 1; i <= duration; i++) {
      const t = Math.min(1, i / ramp)
      const blend = t * t * t * (10 + t * (-15 + 6 * t))
      this.step(from.map((q, j) => q + (to[j] - q) * blend))
      yield
    }
    if (this.pose.tilt > 0.12 || this.footContacts !== 2 || this.padContacts < 6)
      throw new Error('G1 did not settle on both physical feet. Reset the model.')
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
