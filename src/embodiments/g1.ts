import type { Engine } from '../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'
import type { PoseTarget } from './go2'

export interface G1Spec {
  schema: 1
  id: 'g1'
  name: string
  sourceRevision: string
  xmlSha256: string
  glbSha256: string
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
      const jids = m.actuator_trnid
      for (let i = 0; i < m.nu; i++) {
        const j = jids[i * 2]
        expects(
          m.actuator_trntype[i] === 0 &&
            m.jnt_type[j] === 3 &&
            m.actuator_gaintype[i] === 0 &&
            m.actuator_biastype[i] === 1,
          'position servo type',
        )
        expects(
          engine.mj_id2name(m, 3, j) === spec.jointNames[i] &&
            engine.mj_id2name(m, 19, i) === spec.actuatorNames[i],
          'joint/actuator order',
        )
        expects(
          m.jnt_qposadr[j] === spec.qposIndices[i] && m.jnt_dofadr[j] === spec.dofIndices[i],
          'joint indices',
        )
        expects(
          m.jnt_limited[j] && m.actuator_ctrllimited[i] && m.actuator_forcelimited[i],
          'physical limits',
        )
        expects(
          near(m.jnt_range[j * 2], spec.jointMin[i]) && near(m.jnt_range[j * 2 + 1], spec.jointMax[i]),
          'joint limits',
        )
        expects(
          near(m.actuator_ctrlrange[i * 2], spec.controlMin[i]) &&
            near(m.actuator_ctrlrange[i * 2 + 1], spec.controlMax[i]),
          'control limits',
        )
        expects(
          near(m.actuator_forcerange[i * 2], spec.forceMin[i]) &&
            near(m.actuator_forcerange[i * 2 + 1], spec.forceMax[i]),
          'force limits',
        )
        expects(
          near(m.actuator_gainprm[i * 10], spec.kp[i]) &&
            near(m.actuator_biasprm[i * 10 + 1], -spec.kp[i]) &&
            near(m.actuator_biasprm[i * 10 + 2], -spec.kd[i]),
          'original gains',
        )
        expects(
          near(m.actuator_gear[i * 6], 1) &&
            Array.from(m.actuator_gear.slice(i * 6 + 1, i * 6 + 6)).every((v) => v === 0),
          'gear mapping',
        )
      }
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
  get joints() {
    return this.spec.qposIndices.map((i) => this.d.qpos[i] as number)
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
    const s = this.spec
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    s.qposIndices.forEach((q, i) =>
      expects(near(this.d.qpos[q], s.home[i]) && near(this.d.ctrl[i], s.home[i]), 'home keyframe'),
    )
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
      !Array.from(this.d.qpos).every(Number.isFinite) ||
      !Array.from(this.d.qvel).every(Number.isFinite) ||
      !near(this.d.time, before + this.dt)
    )
      throw new Error('G1 physics diverged or reset. Reset the model.')
    for (let i = 0; i < s.nu; i++) {
      const force = this.d.actuator_force[i]
      expects(
        Number.isFinite(force) && force >= s.forceMin[i] - 0.001 && force <= s.forceMax[i] + 0.001,
        'applied force outside original bound',
      )
    }
    if (this.pose.z < 0.65 || this.pose.tilt > 0.45)
      throw new Error('G1 lost upright balance. Reset the model.')
  }
  *move(target: PoseTarget) {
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
