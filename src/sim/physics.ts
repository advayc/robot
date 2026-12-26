import type init from '@mujoco/mujoco'
import type { MjModel, MjData } from '@mujoco/mujoco'

export type Engine = Awaited<ReturnType<typeof init>>
export type Robot = 'biped' | 'quad' | 'spot' | 'arms'
export type Point = { x: number; y: number }
export type Pose = Point & { z: number; yaw: number; tilt: number }
export type Gait = 'walk' | 'creep' | 'turn' | 'adjust' | 'trim' | 'curve' | 'sidestep'
export type Library = Record<Gait, { ctrl: number[][]; mean: number[] }>
export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const ease = (n: number) => n * n * n * (10 + n * (-15 + 6 * n))
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const direction = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x)

/** A fixed-step MuJoCo world. Only reset/shuffle may write positions. */
export class World {
  readonly m: MjModel
  readonly d: MjData
  readonly bodies: string[]
  readonly dt: number
  readonly jointNames: string[]
  readonly neutral: Float64Array
  private readonly xml: string
  readonly kind: Robot
  readonly engine: Engine
  readonly library?: Library
  steps = 0
  constructor(engine: Engine, kind: Robot, xml: string, library?: Library) {
    this.engine = engine
    this.xml = xml
    this.kind = kind
    this.library = library
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    this.dt = this.m.opt.timestep
    this.bodies = Array.from({ length: this.m.nbody }, (_, i) => engine.mj_id2name(this.m, 1, i))
    this.jointNames = Array.from({ length: this.m.nu }, (_, i) =>
      engine.mj_id2name(this.m, 3, this.m.actuator_trnid[2 * i]),
    )
    this.reset()
    this.neutral = this.ctrl.slice()
  }
  /** Bind imported locomotion weights to the exact source model, not just its joint count. */
  async modelFingerprint() {
    if (!globalThis.crypto?.subtle) throw new Error('Model verification requires a secure origin.')
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.xml))
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  }
  sandbox() {
    return new World(this.engine, this.kind, this.xml, this.library)
  }
  get time() {
    return this.steps * this.dt
  }
  get pose(): Pose {
    if (this.kind === 'arms') return { x: 0, y: 0, z: 0, yaw: 0, tilt: 0 }
    const [x, y, z, w, a, b, c] = this.d.qpos as Float64Array
    return {
      x,
      y,
      z,
      yaw: Math.atan2(2 * (w * c + a * b), 1 - 2 * (b * b + c * c)),
      tilt: 2 * Math.asin(Math.min(1, Math.hypot(a, b))),
    }
  }
  get ctrl(): Float64Array {
    return this.d.ctrl
  }
  get fallen() {
    return this.kind !== 'arms' && this.pose.tilt > 1
  }
  get positions(): Float64Array {
    return this.d.xpos
  }
  body(name: string) {
    const i = this.bodies.indexOf(name) * 3
    if (i < 0) throw new Error('Unknown body ' + name)
    const p = this.positions
    return { x: p[i], y: p[i + 1], z: p[i + 2] }
  }
  // The world is allowed to settle before starting the simulation clock.
  reset(cubes?: Point[]) {
    if (this.m.nkey) this.engine.mj_resetDataKeyframe(this.m, this.d, 0)
    else this.engine.mj_resetData(this.m, this.d)
    if (cubes && this.kind === 'arms') {
      cubes.forEach(({ x, y }, i) => {
        this.d.qpos[18 + i * 7] = x
        this.d.qpos[19 + i * 7] = y
      })
    }
    for (let i = 0; i < (this.kind === 'spot' ? 260 : 90); i++) this.engine.mj_step(this.m, this.d)
    this.steps = 0
  }
  step() {
    this.engine.mj_step(this.m, this.d)
    this.steps++
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
