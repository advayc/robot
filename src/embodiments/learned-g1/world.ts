import type { Engine } from '../../sim/physics'
import type { MjData, MjModel } from '@mujoco/mujoco'

export type VelocityCommand = { id: string; label: string; target: number[] }
export type OfficialPolicy = {
  schema: 1
  kind: 'unitree-g1-official-velocity-policy'
  sourceCommit: string
  sourceCheckpointBlob: string
  modelSha256: string
  onnxSha256: string
  glbSha256: string
  visualBodies: string[]
  visualTriangles: number
  physicsDt: number
  policyDt: number
  gaitPeriod: number
  obsDim: number
  inputName: string
  outputName: string
  jointNames: string[]
  defaultJointPos: number[]
  actionScale: number[]
  commands: VelocityCommand[]
}
const expect: (condition: unknown, msg: string) => asserts condition = (condition, msg) => {
  if (!condition) throw new Error('Official G1: ' + msg)
}
const finite = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every(Number.isFinite)
const digest = async (b: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b).buffer)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
export async function verifyPolicy(raw: unknown, xml: Uint8Array, onnx: Uint8Array, glb: Uint8Array) {
  const p = raw as OfficialPolicy
  expect(
    p?.schema === 1 &&
      p.kind === 'unitree-g1-official-velocity-policy' &&
      p.sourceCommit === '9f77178c50d4276d9649689c4901b450a4069bb6' &&
      p.sourceCheckpointBlob === 'b5fc25b7fefd34e59f5b659c6f410c6515e69619',
    'attribution/identity',
  )
  expect(
    p.physicsDt === 0.005 &&
      p.policyDt === 0.02 &&
      p.gaitPeriod === 0.6 &&
      p.obsDim === 98 &&
      p.inputName === 'obs' &&
      p.outputName === 'actions',
    'training ABI',
  )
  expect(
    (await digest(xml)) === p.modelSha256 &&
      (await digest(onnx)) === p.onnxSha256 &&
      (await digest(glb)) === p.glbSha256,
    'artifact digests',
  )
  expect(
    p.modelSha256 === 'e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f' &&
      p.glbSha256 === '0b2119b985f3e40d11512339d8d464fcc6482309c01bb407b8fe9d4ba9af9fa8',
    'exact training-compatible physics and independently licensed detailed visual identity',
  )
  expect(
    p.onnxSha256 === '2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28',
    'official checkpoint digest',
  )
  expect(
    p.jointNames?.length === 29 &&
      new Set(p.jointNames).size === 29 &&
      finite(p.defaultJointPos, 29) &&
      finite(p.actionScale, 29) &&
      p.actionScale.every((x) => x > 0),
    'joint mapping',
  )
  expect(
    p.visualBodies?.length === 30 && new Set(p.visualBodies).size === 30 && p.visualTriangles === 393270,
    'complete detailed visual',
  )
  const commands = [
    [0, 0, 0],
    [0.5, 0, 0],
    [1, 0, 0],
    [0, 0.4, 0],
    [0.3, 0, 0.8],
    [-0.3, 0, 0],
  ]
  expect(
    p.commands?.length === 6 &&
      p.commands.every((c, i) => finite(c.target, 3) && c.target.every((v, j) => v === commands[i][j])),
    'verified command set',
  )
  return p
}
export function rotation([w, x, y, z]: number[]) {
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
function local(r: number[], v: number[]) {
  return [
    r[0] * v[0] + r[3] * v[1] + r[6] * v[2],
    r[1] * v[0] + r[4] * v[1] + r[7] * v[2],
    r[2] * v[0] + r[5] * v[1] + r[8] * v[2],
  ]
}
export class OfficialG1World {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies = new Map<string, number>()
  readonly modelStep = 0.005
  readonly policyStep = 0.02
  private qadr: number[]
  private vadr: number[]
  private actuatorOrder: number[]
  private phase = 0
  private last = new Float32Array(29)
  private ticks = 0
  private epoch = 0
  private priorFoot = [false, false]
  private floor: number
  private footIds: number[][]
  telemetry = {
    velocity: [0, 0, 0],
    yawRate: 0,
    tilt: 0,
    peakTilt: 0,
    height: 0.8,
    forceRatio: 0,
    contacts: [false, false],
    swings: [0, 0],
    distance: 0,
  }
  constructor(
    private engine: Engine,
    xml: string,
    readonly policy: OfficialPolicy,
    private infer: (obs: Float32Array) => Promise<Float32Array>,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const m = this.m,
      jids = policy.jointNames.map((n) => engine.mj_name2id(m, 3, n))
    this.qadr = jids.map((i) => m.jnt_qposadr[i])
    this.vadr = jids.map((i) => m.jnt_dofadr[i])
    this.actuatorOrder = Array.from({ length: m.nu }, (_, i) => jids.indexOf(m.actuator_trnid[2 * i]))
    this.floor = engine.mj_name2id(m, 5, 'floor')
    this.footIds = ['left', 'right'].map((s) =>
      Array.from({ length: 7 }, (_, i) => engine.mj_name2id(m, 5, s + '_foot' + (i + 1) + '_collision')),
    )
    try {
      expect(
        m.nq === 36 && m.nv === 35 && m.nu === 29 && m.neq === 0 && m.opt.timestep === 0.005,
        'separate training-compatible free-base model',
      )
      expect(
        jids.every((i) => i >= 0) &&
          new Set(this.actuatorOrder).size === 29 &&
          this.actuatorOrder.every((i) => i >= 0),
        'actual trained joint order',
      )
      expect(
        Array.from(m.actuator_forcelimited).every(Boolean) &&
          m.actuator_gainprm[engine.mj_name2id(m, 19, 'left_knee_joint') * 10] < 100,
        'original force-limited training actuators (not scripted 500-gain model)',
      )
      for (const name of policy.visualBodies) {
        const id = engine.mj_name2id(m, 1, name)
        expect(id >= 1, 'body mapping ' + name)
        this.bodies.set(name, id)
      }
      expect(this.floor >= 0 && this.footIds.flat().every((i) => i >= 0), 'physical sole capsules')
      this.reset()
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
  reset() {
    this.epoch++
    this.ticks = 0
    this.phase = 0
    this.last.fill(0)
    this.priorFoot = [false, false]
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    this.engine.mj_forward(this.m, this.d)
    this.telemetry = {
      velocity: [0, 0, 0],
      yawRate: 0,
      tilt: 0,
      peakTilt: 0,
      height: this.d.qpos[2],
      forceRatio: 0,
      contacts: [false, false],
      swings: [0, 0],
      distance: 0,
    }
  }
  private contact() {
    const a = [false, false],
      c = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const k = c.get(i)!
        const g = k.geom1 === this.floor ? k.geom2 : k.geom2 === this.floor ? k.geom1 : -1
        for (let j = 0; j < 2; j++) if (this.footIds[j].includes(g)) a[j] = true
        k.delete()
      }
    } finally {
      c.delete()
    }
    return a
  }
  async step(command: VelocityCommand) {
    expect(
      this.policy.commands.some(
        (c) => c.id === command.id && c.target.every((v, j) => v === command.target[j]),
      ),
      'unsupported command',
    )
    expect(this.time < 21, 'bounded 21-second session; reset')
    const epoch = this.epoch,
      R = rotation(Array.from((this.d.qpos as Float64Array).slice(3, 7)))
    const phase = (this.phase + 0.02 / 0.6) % 1,
      cmd = command.target.map(Math.fround)
    const gp =
      Math.hypot(...cmd) < 0.1 ? [0, 0] : [Math.sin(2 * Math.PI * phase), Math.cos(2 * Math.PI * phase)]
    const obs = new Float32Array([
      ...this.d.qvel.slice(3, 6),
      ...local(R, [0, 0, -1]),
      ...cmd,
      ...gp,
      ...this.qadr.map((j, k) => this.d.qpos[j] - Math.fround(this.policy.defaultJointPos[k])),
      ...this.vadr.map((j) => this.d.qvel[j]),
      ...this.last,
    ])
    const a = await this.infer(obs)
    if (epoch !== this.epoch) return false // reset during asynchronous inference
    expect(a.length === 29 && a.every(Number.isFinite), 'typed action output')
    this.phase = phase
    this.last = Float32Array.from(a)
    for (let i = 0; i < 29; i++) {
      const j = this.actuatorOrder[i]
      this.d.ctrl[i] = Math.fround(
        Math.fround(this.policy.defaultJointPos[j]) +
          Math.fround(Math.fround(this.policy.actionScale[j]) * a[j]),
      )
    }
    // Correct training-exact torque-limited servos; no teleport/animation or state injection.
    for (let i = 0; i < 4; i++) {
      this.engine.mj_step(this.m, this.d)
      this.ticks++
      for (let j = 0; j < 29; j++)
        this.telemetry.forceRatio = Math.max(
          this.telemetry.forceRatio,
          Math.abs(this.d.actuator_force[j]) /
            Math.max(
              Math.abs(this.m.actuator_forcerange[j * 2]),
              Math.abs(this.m.actuator_forcerange[j * 2 + 1]),
            ),
        )
    }
    const t = this.telemetry,
      c = this.contact(),
      q = this.d.qpos
    for (let j = 0; j < 2; j++) if (this.priorFoot[j] && !c[j] && c[1 - j]) t.swings[j]++
    this.priorFoot = c
    t.contacts = c
    t.tilt = 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5])))
    t.peakTilt = Math.max(t.peakTilt, t.tilt)
    t.height = q[2]
    t.velocity = local(
      rotation(Array.from((q as Float64Array).slice(3, 7))),
      Array.from((this.d.qvel as Float64Array).slice(0, 3)),
    )
    t.yawRate = this.d.qvel[5]
    t.distance = Math.hypot(q[0], q[1])
    expect(
      t.height > 0.65 && t.peakTilt < 0.18 && t.forceRatio <= 1.000001,
      'left tested balance/force envelope; reset',
    )
    return true
  }
  dispose() {
    this.epoch++
    this.d.delete()
    this.m.delete()
  }
}
