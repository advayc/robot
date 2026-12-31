import type { MjData, MjModel } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import type { OfficialPolicy } from './world'

export type Infer = (obs: Float32Array) => Promise<Float32Array>

export function rotation(q: ArrayLike<number>, offset = 0) {
  const w = q[offset],
    x = q[offset + 1],
    y = q[offset + 2],
    z = q[offset + 3]
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ]
}
export function local(r: number[], v: ArrayLike<number>) {
  return [
    r[0] * v[0] + r[3] * v[1] + r[6] * v[2],
    r[1] * v[0] + r[4] * v[1] + r[7] * v[2],
    r[2] * v[0] + r[5] * v[1] + r[8] * v[2],
  ]
}
export function heading(q: ArrayLike<number>) {
  return Math.atan2(2 * (q[3] * q[6] + q[4] * q[5]), 1 - 2 * (q[5] * q[5] + q[6] * q[6]))
}
export function tilt(q: ArrayLike<number>) {
  return 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5])))
}

export function peakForceRatio(
  m: Pick<MjModel, 'actuator_forcerange'>,
  d: Pick<MjData, 'actuator_force'>,
  peak: number,
) {
  // Each binding creates a WASM view. Read both anew after every physics tick.
  const force = d.actuator_force,
    range = m.actuator_forcerange
  for (let i = 0; i < force.length; i++) {
    const limit = Math.max(Math.abs(range[2 * i]), Math.abs(range[2 * i + 1]))
    peak = Math.max(peak, Math.abs(force[i]) / limit)
  }
  return peak
}

export function countSwings(previous: boolean[], feet: boolean[], swings: number[]) {
  for (let i = 0; i < 2; i++) if (previous[i] && !feet[i] && feet[1 - i]) swings[i]++
}

/** Common Unitree velocity actor. Each world owns its commands and scoring. */
export abstract class G1Controller {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies = new Map<string, number>()
  readonly modelStep = 0.005
  readonly policyStep = 0.02
  protected ticks = 0
  protected readonly feet: number[][]
  private readonly floor: number
  private readonly qadr: number[]
  private readonly vadr: number[]
  private readonly order: number[]
  private readonly last = new Float32Array(29)
  private phase = 0
  private epoch = 0

  protected constructor(
    protected readonly engine: Engine,
    xml: string,
    readonly policy: OfficialPolicy,
    protected readonly infer: Infer,
    private readonly check: (condition: unknown, message: string) => void,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    const m = this.m
    this.d = new engine.MjData(m)
    try {
      const joints = policy.jointNames.map((n) => engine.mj_name2id(m, 3, n))
      const { jnt_qposadr, jnt_dofadr, actuator_trnid } = m
      this.qadr = joints.map((j) => jnt_qposadr[j])
      this.vadr = joints.map((j) => jnt_dofadr[j])
      this.order = Array.from({ length: m.nu }, (_, i) => joints.indexOf(actuator_trnid[2 * i]))
      check(
        m.nu === 29 &&
          joints.every((j) => j >= 0) &&
          new Set(this.order).size === 29 &&
          this.order.every((i) => i >= 0),
        'actual trained joint order',
      )
      check(
        Array.from(m.actuator_forcelimited).every(Boolean),
        'original force-limited training actuators',
      )
      this.floor = engine.mj_name2id(m, 5, 'floor')
      this.feet = ['left', 'right'].map((s) =>
        Array.from({ length: 7 }, (_, i) =>
          engine.mj_name2id(m, 5, s + '_foot' + (i + 1) + '_collision'),
        ),
      )
      check(this.floor >= 0 && this.feet.flat().every((i) => i >= 0), 'physical sole capsules')
      for (const name of policy.visualBodies) {
        const id = engine.mj_name2id(m, 1, name)
        check(id >= 1, 'body mapping ' + name)
        this.bodies.set(name, id)
      }
    } catch (e) {
      this.dispose()
      throw e
    }
  }

  get time() {
    return this.ticks * this.modelStep
  }
  cancelPendingStep() {
    this.epoch++
  }
  protected resetController(yaw?: number, knee?: number) {
    this.epoch++
    this.ticks = 0
    this.phase = 0
    this.last.fill(0)
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    if (yaw) this.d.qpos.set([Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)], 3)
    if (knee) this.d.qpos[this.qadr[this.policy.jointNames.indexOf('left_knee_joint')]] += knee
  }

  protected observe(cmd: Float32Array) {
    const q = this.d.qpos,
      v = this.d.qvel
    const phase = (this.phase + this.policyStep / 0.6) % 1
    // Own the complete observation before asynchronous inference. No solver
    // view survives the call, even if the model is reset or disposed meanwhile.
    // Angular velocity, gravity, command, gait phase, joint offsets, velocities, previous action.
    const obs = new Float32Array(98)
    obs.set(v.subarray(3, 6))
    obs.set(local(rotation(q, 3), [0, 0, -1]), 3)
    obs.set(cmd, 6)
    if (Math.hypot(...cmd) >= 0.1) {
      obs[9] = Math.sin(2 * Math.PI * phase)
      obs[10] = Math.cos(2 * Math.PI * phase)
    }
    for (let i = 0; i < 29; i++) {
      obs[11 + i] = q[this.qadr[i]] - Math.fround(this.policy.defaultJointPos[i])
      obs[40 + i] = v[this.vadr[i]]
    }
    obs.set(this.last, 69)
    return { obs, phase, epoch: this.epoch }
  }
  protected apply(sample: { phase: number; epoch: number }, action: Float32Array, message: string) {
    if (sample.epoch !== this.epoch) return false
    this.check(action.length === 29 && action.every(Number.isFinite), message)
    this.phase = sample.phase
    this.last.set(action)
    const ctrl = this.d.ctrl
    for (let i = 0; i < 29; i++) {
      const j = this.order[i]
      ctrl[i] = Math.fround(
        Math.fround(this.policy.defaultJointPos[j]) +
          Math.fround(Math.fround(this.policy.actionScale[j]) * this.last[j]),
      )
    }
    return true
  }
  protected tick(readings: { forceRatio: number }) {
    this.engine.mj_step(this.m, this.d)
    this.ticks++
    readings.forceRatio = peakForceRatio(this.m, this.d, readings.forceRatio)
  }

  protected contacts(ballGeom?: number) {
    const feet = [false, false],
      hits: number[] = []
    let ground = false
    const { contact, ncon } = this.d
    try {
      for (let i = 0; i < ncon; i++) {
        const c = contact.get(i)!
        const a = c.geom1,
          b = c.geom2
        c.delete()
        if (a === this.floor || b === this.floor) {
          const g = a === this.floor ? b : a
          if (g === ballGeom) ground = true
          for (let j = 0; j < 2; j++) if (this.feet[j].includes(g)) feet[j] = true
        } else if (a === ballGeom || b === ballGeom) hits.push(a === ballGeom ? b : a)
      }
    } finally {
      contact.delete()
    }
    return { feet, ground, hits }
  }
  dispose() {
    this.epoch++
    this.d.delete()
    this.m.delete()
  }
}
