import type { Engine } from '../../sim/physics'
import { sha256 } from '../../model/locomotion-contract'
import { G1Controller, countSwings, local, rotation, tilt, type Infer } from './controller'
export { rotation } from './controller'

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
    (await sha256(xml)) === p.modelSha256 &&
      (await sha256(onnx)) === p.onnxSha256 &&
      (await sha256(glb)) === p.glbSha256,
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
function initialTelemetry(height: number) {
  return {
    velocity: [0, 0, 0],
    yawRate: 0,
    tilt: 0,
    peakTilt: 0,
    height,
    forceRatio: 0,
    contacts: [false, false],
    swings: [0, 0],
    distance: 0,
  }
}

export class OfficialG1World extends G1Controller {
  telemetry!: ReturnType<typeof initialTelemetry>
  constructor(engine: Engine, xml: string, policy: OfficialPolicy, infer: Infer) {
    super(engine, xml, policy, infer, expect)
    const m = this.m
    try {
      expect(
        m.nq === 36 && m.nv === 35 && m.neq === 0 && m.opt.timestep === this.modelStep,
        'separate training-compatible free-base model',
      )
      expect(
        m.actuator_gainprm[engine.mj_name2id(m, 19, 'left_knee_joint') * 10] < 100,
        'original force-limited training actuators (not scripted 500-gain model)',
      )
      this.reset()
    } catch (e) {
      this.dispose()
      throw e
    }
  }
  reset() {
    this.resetController()
    this.engine.mj_forward(this.m, this.d)
    this.telemetry = initialTelemetry(this.d.qpos[2])
  }
  async step(command: VelocityCommand) {
    expect(
      this.policy.commands.some(
        (c) => c.id === command.id && c.target.every((v, j) => v === command.target[j]),
      ),
      'unsupported command',
    )
    expect(this.time < 21, 'bounded 21-second session; reset')
    const sample = this.observe(Float32Array.from(command.target))
    const action = await this.infer(sample.obs)
    if (!this.apply(sample, action, 'typed action output')) return false
    const t = this.telemetry
    for (let i = 0; i < 4; i++) this.tick(t)
    const { feet } = this.contacts()
    countSwings(t.contacts, feet, t.swings)
    t.contacts = feet
    const { qpos: q, qvel: v } = this.d
    t.tilt = tilt(q)
    t.peakTilt = Math.max(t.peakTilt, t.tilt)
    t.height = q[2]
    t.velocity = local(rotation(q, 3), v)
    t.yawRate = v[5]
    t.distance = Math.hypot(q[0], q[1])
    expect(
      t.height > 0.65 && t.peakTilt < 0.18 && t.forceRatio <= 1.000001,
      'left tested balance/force envelope; reset',
    )
    return true
  }
}
