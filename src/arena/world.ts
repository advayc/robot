import type { MjModel, MjData } from '@mujoco/mujoco'
import type { Engine } from '../sim/physics'
import {
  BASKETBALL,
  scoreCrossing,
  validateAction,
  type ShotAction,
  type ShotResult,
  type ScoreCrossing,
  type Vec3,
} from './contract'

/** Data positions can only be written in reset. Shot dynamics are entirely MuJoCo. */
export class ArenaWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly ballGeom: number
  readonly paddleGeom: number
  readonly geomNames: string[]
  private driven = true
  private steps = 0
  private terminalAt: number | null = null
  private hadContact = false
  private crossing: ScoreCrossing | null = null
  private action: ShotAction = { distance: BASKETBALL.initialRange, power: BASKETBALL.initialPower }
  private previous: Vec3 = [0, 0, 0]

  constructor(
    private engine: Engine,
    xml: string,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    const { m } = this
    try {
      this.ballGeom = engine.mj_name2id(m, 5, 'basketball')
      this.paddleGeom = engine.mj_name2id(m, 5, 'paddle')
      this.geomNames = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i))
      if (
        m.nq !== 8 ||
        m.nv !== 7 ||
        m.nu !== 1 ||
        m.nmocap !== 1 ||
        Math.abs(m.opt.timestep - BASKETBALL.timestep) > 1e-10 ||
        this.ballGeom < 0 ||
        this.paddleGeom < 0 ||
        engine.mj_name2id(m, 3, 'arm_slide') !== 0 ||
        engine.mj_name2id(m, 3, 'ball_free') !== 1 ||
        engine.mj_name2id(m, 19, 'shot_motor') !== 0 ||
        engine.mj_name2id(m, 1, 'hoop') < 0 ||
        Math.abs(m.geom_size[this.ballGeom * 3] - BASKETBALL.ballRadius) > 1e-8
      )
        throw new Error('The basketball model does not match the sports-action contract.')
      this.reset(this.action)
    } catch (error) {
      this.d.delete()
      this.m.delete()
      throw error
    }
  }

  reset(action: ShotAction) {
    this.action = { ...validateAction(action) }
    this.engine.mj_resetData(this.m, this.d)
    this.d.mocap_pos[0] = action.distance
    this.engine.mj_forward(this.m, this.d)
    this.previous = this.ball
    this.driven = true
    this.steps = 0
    this.terminalAt = null
    this.hadContact = false
    this.crossing = null
  }

  step() {
    if (this.finished) return
    if (this.d.qpos[0] >= BASKETBALL.releaseAt) this.driven = false
    this.d.ctrl[0] = this.driven ? this.action.power : 0
    this.engine.mj_step(this.m, this.d)
    if (!this.terminal && !this.hadContact) {
      const contacts = this.d.contact
      try {
        for (let i = 0; i < this.d.ncon; i++) {
          const c = contacts.get(i)!
          const a = c.geom1,
            b = c.geom2,
            touching = c.dist <= 0
          c.delete()
          if (
            touching &&
            ((a === this.ballGeom && b === this.paddleGeom) ||
              (b === this.ballGeom && a === this.paddleGeom))
          ) {
            this.hadContact = true
            break
          }
        }
      } finally {
        contacts.delete()
      }
    }
    const position = this.ball
    this.steps++
    if (position.some((v) => !Number.isFinite(v)) || Math.abs(this.d.time - this.time) > 1e-5)
      throw new Error('Invalid physics observation; reset the court.')
    if (!this.terminal) {
      this.crossing = scoreCrossing(this.previous, position, this.action.distance, this.hadContact)
      if (
        this.crossing ||
        (position[2] <= 0.1205 && position[2] < this.previous[2]) ||
        this.steps >= BASKETBALL.steps
      ) {
        // MjData owns the warning vector and its elements. The JS wrappers
        // are borrowed (deleting the vector corrupts subsequent resets).
        const warnings = this.d.warning
        for (let i = 0; i < warnings.size(); i++) {
          const warning = warnings.get(i)!
          if (warning.number > 0) throw new Error('MuJoCo reported an invalid physics state.')
        }
        this.terminalAt = this.steps
      }
    }
    this.previous = position
  }

  get ball(): Vec3 {
    return [this.d.qpos[1], this.d.qpos[2], this.d.qpos[3]]
  }
  get speed() {
    return Math.hypot(this.d.qvel[1], this.d.qvel[2], this.d.qvel[3])
  }
  get time() {
    return this.steps * BASKETBALL.timestep
  }
  /** Score is frozen on the same terminal condition as native training. Play
   * another 0.8 s only to let the viewer observe the genuine aftermath. */
  get terminal() {
    return this.terminalAt !== null
  }
  get finished() {
    return this.terminalAt !== null && this.steps >= this.terminalAt + 400
  }
  get contact() {
    return this.hadContact
  }
  get rimCrossing() {
    return this.crossing
  }
  get result(): ShotResult {
    return {
      ...this.action,
      made: this.crossing?.made === true,
      contact: this.contact,
      crossing: this.crossing,
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
