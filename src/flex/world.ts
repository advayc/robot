import type { Engine } from '../sim/physics'
import type { MjModel, MjData } from '@mujoco/mujoco'

export const materials = { soft: 10000, medium: 40000, firm: 150000 } as const
export type Material = keyof typeof materials
export const dt = 0.002,
  duration = 3,
  stepsPerTrial = duration / dt
export const pins = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 17, 18, 26, 27, 35, 36, 44, 45, 53, 54, 62, 63, 71, 72, 73, 74, 75, 76,
  77, 78, 79, 80,
]
export type Trial = {
  material: Material
  youngPa: number
  dropHeight: number
  simulatedSeconds: number
  peakCenterSag: number
  anchorDrift: number
  contactSteps: number
  minimumBallZ: number
  ballZ: number
  finished: boolean
}
export function validateSettings(material: unknown, height: unknown) {
  if (
    typeof material !== 'string' ||
    !Object.hasOwn(materials, material) ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height < 0.2 ||
    height > 0.55
  )
    throw new Error('Choose a valid fabric and drop height from 0.20 to 0.55 m.')
  return { material: material as Material, height }
}

/** MuJoCo 4.2 finite-element flex and rigid ball, not a neural solver. No state write after reset. */
export class FlexWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly ballQ: number
  readonly ballGeom: number
  readonly rest: Float64Array
  readonly triangles: Uint32Array
  readonly modelXml: string
  private steps = 0
  private contactSteps = 0
  private peakCenterSag = 0
  private anchorDrift = 0
  private minimumBallZ = Infinity
  private settings: ReturnType<typeof validateSettings>

  constructor(
    private engine: Engine,
    xml: string,
    material: Material = 'medium',
    height = 0.37,
  ) {
    this.settings = validateSettings(material, height)
    if (xml.match(/young="40000"/g)?.length !== 1) throw Error('Unexpected flex source model.')
    this.modelXml = xml.replace('young="40000"', `young="${materials[material]}"`)
    this.m = engine.MjModel.from_xml_string(this.modelXml)
    this.d = new engine.MjData(this.m)
    try {
      const m = this.m
      const joint = engine.mj_name2id(m, 3, 'ball_free')
      this.ballGeom = engine.mj_name2id(m, 5, 'ball')
      if (
        joint < 0 ||
        this.ballGeom < 0 ||
        m.nflex !== 1 ||
        m.nflexvert !== 81 ||
        m.nflexelem !== 128 ||
        m.flex_dim[0] !== 2 ||
        m.nq !== 154 ||
        Math.abs(m.opt.timestep - dt) > 1e-10
      )
        throw Error('Unexpected flex physics dimensions.')
      this.ballQ = m.jnt_qposadr[joint]
      this.triangles = Uint32Array.from(m.flex_elem.subarray(0, 384))
      if (this.triangles.some((i) => i >= 81)) throw Error('Invalid flex triangle index.')
      this.engine.mj_forward(m, this.d)
      this.rest = Float64Array.from(this.d.flexvert_xpos)
      if (this.rest.length !== 243 || Math.abs(this.rest[40 * 3 + 2] - 0.72) > 1e-8)
        throw Error('Unexpected net layout.')
      this.reset(height)
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  reset(height = this.settings.height) {
    this.settings = validateSettings(this.settings.material, height)
    this.engine.mj_resetData(this.m, this.d)
    this.d.qpos[this.ballQ + 2] = 0.72 + 0.1 + height
    this.engine.mj_forward(this.m, this.d)
    this.steps = this.contactSteps = this.peakCenterSag = this.anchorDrift = 0
    this.minimumBallZ = this.ball[2]
  }
  get vertices(): Float64Array {
    return this.d.flexvert_xpos
  }
  get ball(): readonly [number, number, number] {
    return [this.d.qpos[this.ballQ], this.d.qpos[this.ballQ + 1], this.d.qpos[this.ballQ + 2]]
  }
  get finished() {
    return this.steps >= stepsPerTrial
  }
  get centerSag() {
    return this.rest[122] - this.vertices[122]
  }
  get result(): Trial {
    return {
      material: this.settings.material,
      youngPa: materials[this.settings.material],
      dropHeight: this.settings.height,
      simulatedSeconds: this.steps * dt,
      peakCenterSag: this.peakCenterSag,
      anchorDrift: this.anchorDrift,
      contactSteps: this.contactSteps,
      minimumBallZ: this.minimumBallZ,
      ballZ: this.ball[2],
      finished: this.finished,
    }
  }
  step() {
    if (this.finished) return
    this.engine.mj_step(this.m, this.d)
    const next = this.steps + 1
    const v = this.vertices
    if (
      this.ball.some((x) => !Number.isFinite(x)) ||
      v.some((x) => !Number.isFinite(x)) ||
      !Number.isFinite(this.d.time) ||
      Math.abs(this.d.time - next * dt) > 1e-6
    )
      throw Error('Invalid simulation state. Reset the trial.')
    for (const i of pins)
      this.anchorDrift = Math.max(
        this.anchorDrift,
        Math.hypot(
          v[i * 3] - this.rest[i * 3],
          v[i * 3 + 1] - this.rest[i * 3 + 1],
          v[i * 3 + 2] - this.rest[i * 3 + 2],
        ),
      )
    this.peakCenterSag = Math.max(this.peakCenterSag, this.centerSag)
    this.minimumBallZ = Math.min(this.minimumBallZ, this.ball[2])
    // MuJoCo contact fields identify flex index and actual colliding rigid geom.
    if (this.d.ncon) {
      const contacts = this.d.contact
      try {
        for (let i = 0; i < this.d.ncon; i++) {
          const c = contacts.get(i)!
          const touch =
            c.dist <= 0 &&
            (c.geom[0] === this.ballGeom || c.geom[1] === this.ballGeom) &&
            (c.flex[0] === 0 || c.flex[1] === 0)
          c.delete()
          if (touch) {
            this.contactSteps++
            break
          }
        }
      } finally {
        contacts.delete()
      }
    }
    if (next === stepsPerTrial) {
      const warnings = this.d.warning
      for (let i = 0; i < warnings.size(); i++)
        if (warnings.get(i)!.number > 0) throw Error('MuJoCo reported an invalid physics state.')
    }
    this.steps = next
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
