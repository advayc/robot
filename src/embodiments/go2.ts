import type { Engine } from '../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'

export interface Go2Spec {
  schema: 1
  id: 'go2'
  name: string
  sourceRevision: string
  xmlSha256: string
  glbSha256: string
  visualTriangles: number
  nq: 19
  nv: 18
  nu: 12
  timestep: number
  jointNames: string[]
  actuatorNames: string[]
  qposIndices: number[]
  dofIndices: number[]
  jointMin: number[]
  jointMax: number[]
  torqueMin: number[]
  torqueMax: number[]
  home: number[]
  crouch: number[]
  kp: number[]
  kd: number[]
  renderedBodies: string[]
  footNames: string[]
}
export type PoseTarget = 'stand' | 'crouch'

const expects: (condition: unknown, detail: string) => asserts condition = (condition, detail) => {
  if (!condition) throw new Error('Incompatible Go2 embodiment: ' + detail)
}
const finiteArray = (xs: unknown, size: number) =>
  Array.isArray(xs) && xs.length === size && xs.every((x) => typeof x === 'number' && Number.isFinite(x))
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b))
const digest = /^[0-9a-f]{64}$/
export function validateGo2Spec(raw: unknown): Go2Spec {
  expects(raw && typeof raw === 'object', 'manifest object')
  const m = raw as Go2Spec
  expects(m.schema === 1 && m.id === 'go2' && m.nq === 19 && m.nv === 18 && m.nu === 12, 'dimensions')
  expects(m.name === 'Unitree Go2' && /^[0-9a-f]{40}$/.test(m.sourceRevision), 'model identity')
  expects(m.visualTriangles === 398432, 'complete visual triangle count')
  expects(digest.test(m.xmlSha256) && digest.test(m.glbSha256), 'checksums')
  expects(typeof m.timestep === 'number' && m.timestep >= 0.001 && m.timestep <= 0.01, 'timestep')
  for (const k of ['jointNames', 'actuatorNames'] as const)
    expects(
      Array.isArray(m[k]) &&
        m[k].length === m.nu &&
        m[k].every((s) => typeof s === 'string' && !!s) &&
        new Set(m[k]).size === m.nu,
      k,
    )
  for (const key of [
    'qposIndices',
    'dofIndices',
    'jointMin',
    'jointMax',
    'torqueMin',
    'torqueMax',
    'home',
    'crouch',
    'kp',
    'kd',
  ] as const)
    expects(finiteArray(m[key], 12), key)
  for (const key of ['qposIndices', 'dofIndices'] as const)
    expects(m[key].every((x) => Number.isInteger(x)) && new Set(m[key]).size === 12, key)
  expects(
    Array.isArray(m.renderedBodies) &&
      m.renderedBodies.length === 13 &&
      m.renderedBodies.every((v) => typeof v === 'string' && !!v) &&
      new Set(m.renderedBodies).size === 13,
    'visual body mapping',
  )
  expects(Array.isArray(m.footNames) && m.footNames.join() === 'FL,FR,RL,RR', 'feet')
  for (let i = 0; i < m.nu; i++) {
    expects(m.qposIndices[i] >= 7 && m.qposIndices[i] < m.nq, 'qpos index')
    expects(m.dofIndices[i] >= 6 && m.dofIndices[i] < m.nv, 'dof index')
    expects(
      m.jointMin[i] < m.jointMax[i] &&
        m.home[i] >= m.jointMin[i] &&
        m.home[i] <= m.jointMax[i] &&
        m.crouch[i] >= m.jointMin[i] &&
        m.crouch[i] <= m.jointMax[i],
      'joint targets',
    )
    expects(
      m.torqueMin[i] < 0 && m.torqueMax[i] > 0 && m.torqueMin[i] >= -50 && m.torqueMax[i] <= 50,
      'torque bounds',
    )
    expects(m.kp[i] > 0 && m.kp[i] <= 100 && m.kd[i] > 0 && m.kd[i] <= 10, 'PD gains')
  }
  return m
}

export async function assetFingerprint(bytes: Uint8Array) {
  expects(globalThis.crypto?.subtle, 'HTTPS or localhost is required for verification')
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
}

export class Go2World {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies: Map<string, number>
  readonly dt: number
  readonly floorId: number
  readonly feet: Set<number>
  readonly targets: Float64Array
  private ticks = 0
  private readonly engine: Engine
  readonly spec: Go2Spec
  constructor(engine: Engine, xml: string, spec: Go2Spec) {
    this.engine = engine
    this.spec = validateGo2Spec(spec)
    const m = (this.m = engine.MjModel.from_xml_string(xml))
    this.d = new engine.MjData(m)
    this.dt = m.opt.timestep
    try {
      expects(
        m.nq === spec.nq &&
          m.nv === spec.nv &&
          m.nu === spec.nu &&
          m.nkey === 1 &&
          near(m.opt.timestep, spec.timestep),
        'physics dimensions/keyframe',
      )
      const jids = m.actuator_trnid
      for (let i = 0; i < m.nu; i++) {
        const joint = jids[2 * i]
        expects(m.actuator_trntype[i] === 0 && m.jnt_type[joint] === 3, 'not a hinge torque actuator')
        expects(
          engine.mj_id2name(m, 3, joint) === spec.jointNames[i] &&
            engine.mj_id2name(m, 19, i) === spec.actuatorNames[i],
          'actuator and joint names',
        )
        expects(
          m.jnt_qposadr[joint] === spec.qposIndices[i] && m.jnt_dofadr[joint] === spec.dofIndices[i],
          'joint state indices',
        )
        expects(m.jnt_limited[joint] && m.actuator_ctrllimited[i], 'missing physical limits')
        expects(
          near(m.jnt_range[joint * 2], spec.jointMin[i]) &&
            near(m.jnt_range[joint * 2 + 1], spec.jointMax[i]),
          'joint ranges',
        )
        expects(
          near(m.actuator_ctrlrange[i * 2], spec.torqueMin[i]) &&
            near(m.actuator_ctrlrange[i * 2 + 1], spec.torqueMax[i]),
          'torque ranges',
        )
        expects(
          near(m.actuator_gear[i * 6], 1) &&
            Array.from(m.actuator_gear.slice(i * 6 + 1, i * 6 + 6)).every((v) => v === 0),
          'gear mapping',
        )
      }
      this.bodies = new Map()
      for (const name of spec.renderedBodies) {
        const i = engine.mj_name2id(m, 1, name)
        expects(i > 0, 'missing visual body ' + name)
        this.bodies.set(name, i)
      }
      this.floorId = engine.mj_name2id(m, 5, 'floor')
      this.feet = new Set(spec.footNames.map((name) => engine.mj_name2id(m, 5, name)))
      expects(this.floorId >= 0 && this.feet.size === 4 && !this.feet.has(-1), 'contact topology')
      this.targets = new Float64Array(spec.home)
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
  get footContacts() {
    const feet = new Set<number>()
    const contacts = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const c = contacts.get(i)!
        if (c.geom1 === this.floorId && this.feet.has(c.geom2)) feet.add(c.geom2)
        if (c.geom2 === this.floorId && this.feet.has(c.geom1)) feet.add(c.geom1)
        c.delete()
      }
    } finally {
      contacts.delete()
    }
    return feet.size
  }
  get joints() {
    return this.spec.qposIndices.map((i) => this.d.qpos[i] as number)
  }
  reset() {
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    this.spec.qposIndices.forEach((q, i) =>
      expects(near(this.d.qpos[q], this.spec.home[i]), 'home keyframe'),
    )
    for (let i = 0; i < Math.round(2 / this.dt); i++) this.step(this.spec.home)
    this.ticks = 0
    expects(this.pose.tilt < 0.1 && this.footContacts === 4, 'standing pose failed to settle')
  }
  step(target: ArrayLike<number>) {
    const s = this.spec
    expects(target.length === this.m.nu, 'target length')
    const ctrls = new Float64Array(this.m.nu)
    for (let i = 0; i < this.m.nu; i++) {
      const q = target[i]
      expects(
        Number.isFinite(q) && q >= s.jointMin[i] && q <= s.jointMax[i],
        'target outside joint range',
      )
      const torque =
        s.kp[i] * (q - this.d.qpos[s.qposIndices[i]]) - s.kd[i] * this.d.qvel[s.dofIndices[i]]
      expects(Number.isFinite(torque), 'non-finite torque')
      ctrls[i] = Math.max(s.torqueMin[i], Math.min(s.torqueMax[i], torque))
    }
    this.targets.set(target)
    this.d.ctrl.set(ctrls)
    const before = this.d.time
    this.engine.mj_step(this.m, this.d)
    this.ticks++
    if (
      !Array.from(this.d.qpos).every(Number.isFinite) ||
      !Array.from(this.d.qvel).every(Number.isFinite) ||
      !near(this.d.time, before + this.dt)
    )
      throw new Error('Physics diverged or reset unexpectedly. Reset the embodiment.')
    if (this.pose.z < 0.08 || this.pose.tilt > 0.65)
      throw new Error('The Go2 pose controller lost its balance. Reset the embodiment.')
  }
  *move(target: PoseTarget) {
    const from = this.joints
    const to = this.spec[target === 'stand' ? 'home' : 'crouch']
    const duration = Math.round(2 / this.dt)
    const ramp = Math.round(1 / this.dt)
    for (let i = 1; i <= duration; i++) {
      const t = Math.min(1, i / ramp)
      const blend = t * t * t * (10 + t * (-15 + 6 * t))
      this.step(from.map((q, j) => q + (to[j] - q) * blend))
      yield
    }
    if (this.pose.tilt > 0.12 || this.footContacts !== 4)
      throw new Error('The pose did not settle on all four feet.')
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
