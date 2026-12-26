import type { MjModel, MjData } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import {
  BADMINTON as C,
  legalReturn,
  validateAction,
  type ReturnAction,
  type ReturnResult,
} from './contract'

/** The same terminal/contact/drag logic used by native MuJoCo training. */
export class BadmintonWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly geomNames: string[]
  private racket: number
  private shuttleGeom: number
  private shuttleBody: number
  private net: number
  private steps = 0
  private terminalAt: number | null = null
  private stopped = false
  private action: ReturnAction = { speed: 7.5, serveHeight: 2.7, racketHeight: 2.05, delay: 0.27 }
  private contact = false
  private active = false
  private netHit = false
  private clearance: number | null = null
  private landing: [number, number] | null = null
  private previous: [number, number, number] = [0, 0, 0]
  constructor(
    private engine: Engine,
    xml: string,
  ) {
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    try {
      const m = this.m
      this.geomNames = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i))
      this.racket = engine.mj_name2id(m, 5, 'racket_face')
      this.shuttleGeom = engine.mj_name2id(m, 5, 'shuttle_contact')
      this.shuttleBody = engine.mj_name2id(m, 1, 'shuttle')
      this.net = engine.mj_name2id(m, 5, 'net')
      if (
        m.nq !== 9 ||
        m.nv !== 8 ||
        m.nu !== 2 ||
        Math.abs(m.opt.timestep - C.timestep) > 1e-10 ||
        this.racket < 0 ||
        this.shuttleGeom < 0 ||
        this.shuttleBody < 0 ||
        this.net < 0 ||
        engine.mj_name2id(m, 3, 'height') !== 0 ||
        engine.mj_name2id(m, 3, 'stroke') !== 1 ||
        engine.mj_name2id(m, 3, 'shuttle_free') !== 2 ||
        engine.mj_name2id(m, 19, 'height_motor') !== 0 ||
        engine.mj_name2id(m, 19, 'stroke_motor') !== 1 ||
        Math.abs(m.geom_size[this.shuttleGeom * 3] - C.radius) > 1e-10
      )
        throw new Error('Badminton model does not match the return contract.')
      this.reset(this.action)
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  reset(action: ReturnAction) {
    this.action = { ...validateAction(action) }
    const d = this.d
    this.engine.mj_resetData(this.m, d)
    d.qpos[0] = d.ctrl[0] = action.racketHeight - 1.7
    d.qpos[2] = C.serveOriginX
    d.qpos[3] = 0
    d.qpos[4] = action.serveHeight
    d.qvel[2] = -action.speed
    d.qvel[3] = 0
    d.qvel[4] = 0.1
    this.engine.mj_forward(this.m, d)
    this.previous = this.shuttle
    this.steps = 0
    this.terminalAt = null
    this.stopped = this.contact = this.active = this.netHit = false
    this.clearance = null
    this.landing = null
  }
  step() {
    if (this.finished) return
    const d = this.d
    this.stopped ||= d.qpos[1] >= C.strokeStop
    d.ctrl[1] = d.time + 1e-10 >= this.action.delay && !this.stopped && !this.terminal ? 1 : 0
    const v = [d.qvel[2], d.qvel[3], d.qvel[4]],
      speed = Math.hypot(...v)
    for (let i = 0; i < 3; i++) d.xfrc_applied[this.shuttleBody * 6 + i] = -C.drag * speed * v[i]
    const motorOn = d.ctrl[1] > 0,
      strokeVelocity = d.qvel[1]
    this.engine.mj_step(this.m, d)
    this.steps++
    const pos = this.shuttle
    if (!Array.from(d.qpos as Float64Array).every(Number.isFinite) || Math.abs(d.time - this.time) > 1e-5)
      throw new Error('Invalid shuttle simulation state.')
    if (!this.terminal) {
      const contacts = d.contact
      try {
        for (let i = 0; i < d.ncon; i++) {
          const c = contacts.get(i)!
          const touching = c.dist <= 0,
            a = c.geom1,
            b = c.geom2
          c.delete()
          if (!touching) continue
          if (
            !this.contact &&
            ((a === this.racket && b === this.shuttleGeom) ||
              (b === this.racket && a === this.shuttleGeom))
          ) {
            this.contact = true
            this.active = motorOn && strokeVelocity > 0.15
          } else if (
            (a === this.net && b === this.shuttleGeom) ||
            (b === this.net && a === this.shuttleGeom)
          )
            this.netHit = true
        }
      } finally {
        contacts.delete()
      }
      if (this.contact && this.clearance === null && this.previous[0] < 0 && pos[0] >= 0) {
        const f = -this.previous[0] / (pos[0] - this.previous[0])
        this.clearance = this.previous[2] + f * (pos[2] - this.previous[2]) - C.netHeight - C.radius
      }
      if (pos[2] <= C.radius + 0.0005 && d.qvel[4] < 0) this.landing = [pos[0], pos[1]]
      if (this.landing || (!this.contact && pos[0] < -2.6) || this.steps >= C.steps) {
        // Data owns the warning records: never destroy borrowed wrappers.
        const warnings = d.warning
        for (let i = 0; i < warnings.size(); i++)
          if (warnings.get(i)!.number > 0) throw new Error('MuJoCo reported invalid shuttle dynamics.')
        this.terminalAt = this.steps
      }
    }
    this.previous = pos
  }
  get shuttle(): [number, number, number] {
    return [this.d.qpos[2], this.d.qpos[3], this.d.qpos[4]]
  }
  get speed() {
    return Math.hypot(this.d.qvel[2], this.d.qvel[3], this.d.qvel[4])
  }
  get time() {
    return this.steps * C.timestep
  }
  get terminal() {
    return this.terminalAt !== null
  }
  get finished() {
    return this.terminalAt !== null && this.steps >= this.terminalAt + 150
  }
  get result(): ReturnResult {
    const r = {
      ...this.action,
      contact: this.contact,
      active: this.active,
      netHit: this.netHit,
      clearance: this.clearance,
      landing: this.landing,
    }
    return { ...r, scored: legalReturn(r) }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
