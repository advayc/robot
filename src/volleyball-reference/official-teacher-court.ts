import type { Engine } from '../sim/physics'
import { peakForceRatio } from '../sim/actuator-force'
import type { MjData, MjModel } from '@mujoco/mujoco'
import { sha } from '../humanoid-defense/world'
const SOURCE = 'e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f'
const ACTOR = '2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28'
const MAX_FORCE_FRACTION = 1.000001
export type TeacherPolicy = {
  sourceCommit: string
  kind: string
  modelSha256: string
  onnxSha256: string
  physicsDt: number
  policyDt: number
  gaitPeriod: number
  obsDim: number
  inputName: string
  outputName: string
  jointNames: string[]
  defaultJointPos: number[]
  actionScale: number[]
}
const finite = (x: ArrayLike<number>, n: number) => x.length === n && Array.from(x).every(Number.isFinite)
export async function verifyTeacher(
  policy: TeacherPolicy,
  base: Uint8Array,
  actor: Uint8Array,
  court: Uint8Array,
  report: {
    baseModelSha256: string
    onnxSha256: string
    derivedModelSha256: string
    physicsDt: number
    policyDt: number
  },
) {
  if (
    policy.kind !== 'unitree-g1-official-velocity-policy' ||
    policy.sourceCommit !== '9f77178c50d4276d9649689c4901b450a4069bb6' ||
    policy.modelSha256 !== SOURCE ||
    policy.onnxSha256 !== ACTOR ||
    (await sha(base)) !== SOURCE ||
    (await sha(actor)) !== ACTOR ||
    report.baseModelSha256 !== SOURCE ||
    report.onnxSha256 !== ACTOR ||
    (await sha(court)) !== report.derivedModelSha256 ||
    policy.physicsDt !== 0.005 ||
    policy.policyDt !== 0.02 ||
    policy.gaitPeriod !== 0.6 ||
    policy.obsDim !== 98 ||
    report.physicsDt !== 0.005 ||
    report.policyDt !== 0.02 ||
    policy.jointNames.length !== 29 ||
    new Set(policy.jointNames).size !== 29 ||
    !finite(policy.defaultJointPos, 29) ||
    !finite(policy.actionScale, 29)
  )
    throw Error('Official residual teacher fingerprint mismatch.')
}
function rotation(q: ArrayLike<number>) {
  const [w, x, y, z] = Array.from(q)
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
type PreparedReset = {
  qpos: number[]
  qvel: number[]
  ctrl: number[]
  teacherPhase: number
  previousAction: number[]
  rightHandCenter: number[]
}
export class OfficialTeacherCourt {
  readonly m: MjModel
  readonly d: MjData
  private q: number[]
  private v: number[]
  private trn: number[]
  private previous = new Float32Array(29)
  private phase = 0
  private ticks = 0
  private arm: number[]
  readonly ballId: number
  contacts: Record<string, number> = {}
  peakTilt = 0
  minHeight = 2
  forceFraction = 0
  constructor(
    private engine: Engine,
    xml: string,
    readonly policy: TeacherPolicy,
    private infer: (x: Float32Array) => Promise<Float32Array>,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    try {
      const m = this.m,
        jids = policy.jointNames.map((n) => engine.mj_name2id(m, 3, n))
      const { jnt_qposadr, jnt_dofadr, actuator_trnid } = m
      this.q = jids.map((id) => jnt_qposadr[id])
      this.v = jids.map((id) => jnt_dofadr[id])
      this.trn = Array.from({ length: m.nu }, (_, i) => jids.indexOf(actuator_trnid[2 * i]))
      this.arm = policy.jointNames.map((n) => (/shoulder|elbow|wrist/.test(n) ? 1 : 0))
      this.ballId = engine.mj_name2id(m, 5, 'volleyball')
      if (
        m.opt.timestep !== 0.005 ||
        m.nu !== 29 ||
        m.neq !== 0 ||
        !((m.nq === 36 && m.nv === 35) || (m.nq === 43 && m.nv === 41 && this.ballId >= 0)) ||
        new Set(this.trn).size !== 29 ||
        this.trn.some((i) => i < 0) ||
        !Array.from(m.actuator_forcelimited).every(Boolean)
      )
        throw Error('Wrong teacher physics/actuator contract.')
      this.reset()
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  reset() {
    this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    this.engine.mj_forward(this.m, this.d)
    this.previous.fill(0)
    this.phase = 0
    this.ticks = 0
    this.contacts = {}
    this.peakTilt = 0
    this.minHeight = 2
    this.forceFraction = 0
  }
  /** Independent fixed-reset contact experiment, never called mid-episode. */
  resetProbe(r: PreparedReset, offset: number[], velocity: number[]) {
    if (
      this.ballId < 0 ||
      !finite(r.qpos, 43) ||
      !finite(r.qvel, 41) ||
      !finite(r.ctrl, 29) ||
      !finite(r.previousAction, 29) ||
      !finite(r.rightHandCenter, 3) ||
      !finite(offset, 3) ||
      !finite(velocity, 3) ||
      r.teacherPhase < 0 ||
      r.teacherPhase >= 1
    )
      throw Error('Invalid prepared practice reset.')
    this.reset()
    this.d.qpos.set(r.qpos)
    this.d.qvel.set(r.qvel)
    this.d.ctrl.set(r.ctrl)
    this.d.qpos.set(
      r.rightHandCenter.map((v, i) => v + offset[i]),
      36,
    )
    this.d.qpos.set([1, 0, 0, 0], 39)
    this.d.qvel.set([...velocity, 0, 0, 0], 35)
    this.phase = r.teacherPhase
    this.previous.set(r.previousAction)
    this.engine.mj_forward(this.m, this.d)
  }
  private observation(cmd: number[]) {
    const { qpos, qvel } = this.d
    const r = rotation(qpos.subarray(3, 7)),
      gp =
        Math.hypot(...cmd) < 0.1
          ? [0, 0]
          : [Math.sin(2 * Math.PI * this.phase), Math.cos(2 * Math.PI * this.phase)]
    return Float32Array.from([
      ...qvel.subarray(3, 6),
      -r[6],
      -r[7],
      -r[8],
      ...cmd,
      ...gp,
      ...this.q.map((idx, i) => qpos[idx] - this.policy.defaultJointPos[i]),
      ...this.v.map((idx) => qvel[idx]),
      ...this.previous,
    ])
  }
  async step(cmd: number[], residual?: Float32Array, mode: 'arm' | 'whole' = 'arm') {
    if (!finite(cmd, 3) || (residual && !finite(residual, 29)))
      throw Error('Invalid teacher/residual input')
    this.phase = (this.phase + 0.02 / 0.6) % 1
    const obs = this.observation(cmd)
    if (!finite(obs, 98)) throw Error('Nonfinite teacher obs')
    const base = await this.infer(obs)
    if (!finite(base, 29)) throw Error('Actor output mismatch')
    const out = Float32Array.from(
      base,
      (v, i) =>
        v +
        (residual
          ? Math.max(-1, Math.min(1, residual[i])) * (mode === 'arm' ? 0.25 * this.arm[i] : 0.15)
          : 0),
    )
    this.previous.set(out)
    this.d.ctrl.set(
      this.trn.map((i) => this.policy.defaultJointPos[i] + this.policy.actionScale[i] * out[i]),
    )
    for (let sub = 0; sub < 4; sub++) {
      this.engine.mj_step(this.m, this.d)
      this.ticks++
      const qpos = this.d.qpos
      if (
        !qpos.every(Number.isFinite) ||
        !this.d.qvel.every(Number.isFinite) ||
        Math.abs(this.d.time - this.ticks * 0.005) > 1e-5
      )
        throw Error('Invalid physical rollout')
      this.forceFraction = peakForceRatio(
        this.d.actuator_force,
        this.m.actuator_forcerange,
        this.forceFraction,
        MAX_FORCE_FRACTION,
      )
      if (this.forceFraction > MAX_FORCE_FRACTION) throw Error('Original actuator force limit exceeded')
      if (this.ballId >= 0) {
        const cs = this.d.contact
        try {
          for (let i = 0; i < this.d.ncon; i++) {
            const ct = cs.get(i)!,
              a = ct.geom[0],
              b = ct.geom[1],
              touch = ct.dist <= 0
            ct.delete()
            if (touch && (a === this.ballId || b === this.ballId)) {
              const other = a === this.ballId ? b : a,
                adr = this.m.name_geomadr[other],
                name =
                  adr < 0 || this.m.names[adr] === 0
                    ? 'unnamed-geom-' + other
                    : this.engine.mj_id2name(this.m, 5, other)
              this.contacts[name] ??= this.ticks
            }
          }
        } finally {
          cs.delete()
        }
      }
      this.minHeight = Math.min(this.minHeight, qpos[2])
      this.peakTilt = Math.max(this.peakTilt, 2 * Math.asin(Math.min(1, Math.hypot(qpos[4], qpos[5]))))
    }
    return { obs, base, applied: out }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
