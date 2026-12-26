import type { Engine } from '../sim/physics'
import type { MjModel, MjData } from '@mujoco/mujoco'
import { validateG1Spec, type G1Spec } from '../embodiments/g1'
import { sha } from '../humanoid-defense/world'
type Contact = { step: number; position: number[] }
type Crossing = Contact & { lastSenderStep: number | null; clean: boolean }
type ExchangeCrossing = Contact & { direction: 'toCoral' | 'toBlue'; clean: boolean }
export type Contract = {
  schemaVersion: 1
  kind: string
  modelSha256: string
  sourceSha256: string
  hullSha256: string
  sourceRevision: string
  timestep: number
  steps: number
  ballRadiusM: number
  ballMassKg: number
  gravityMps2: number[]
  initial: { qpos: number[]; qvel: number[]; ctrl: number[] }
  targets: { swing: number[]; home: number[] }
  timing: { hold: number; swing: number; recoverReady: number; recoverHome: number }
  gate: { railTopM: number; halfCourtWidthM: number; courtLengthM: number }
}
const finite = (x: number[], n: number) => Array.isArray(x) && x.length === n && x.every(Number.isFinite)
const near = (x: number, y: number) => Math.abs(x - y) < 1e-5 * Math.max(1, Math.abs(x), Math.abs(y))
const cubic = (t: number) => {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}
export async function contractFrom(xml: Uint8Array, raw: unknown, spec: G1Spec, hull: Uint8Array) {
  const c = raw as Contract
  if (
    !c ||
    c.schemaVersion !== 1 ||
    c.kind !== 'paired-g1-scripted-pass' ||
    c.timestep !== 0.002 ||
    c.steps !== 3000 ||
    c.ballRadiusM !== 0.105 ||
    c.ballMassKg !== 0.27 ||
    !finite(c.gravityMps2, 3) ||
    c.gravityMps2[0] !== 0 ||
    c.gravityMps2[1] !== 0 ||
    c.gravityMps2[2] !== -9.81 ||
    c.modelSha256 !== (await sha(xml)) ||
    c.sourceSha256 !== spec.xmlSha256 ||
    c.sourceRevision !== spec.sourceRevision ||
    c.hullSha256 !== (await sha(hull)) ||
    !finite(c.initial?.qpos, 79) ||
    !finite(c.initial?.qvel, 76) ||
    !finite(c.initial?.ctrl, 58) ||
    !finite(c.targets?.swing, 58) ||
    !finite(c.targets?.home, 58) ||
    c.timing?.hold !== 0.6 ||
    c.timing?.swing !== 0.4 ||
    c.timing?.recoverReady !== 1.3 ||
    c.timing?.recoverHome !== 3.2 ||
    c.gate?.railTopM !== 1.004 ||
    c.gate?.halfCourtWidthM !== 1.1 ||
    c.gate?.courtLengthM !== 2.05
  )
    throw Error('Invalid paired pass contract.')
  return c
}
export class PairedPassWorld {
  readonly m: MjModel
  readonly d: MjData
  readonly spec: G1Spec
  readonly bodies = new Map<string, number>()
  readonly padGroups: Set<number>[] = []
  readonly hands = new Map<number, string>()
  readonly floor: number
  readonly ballGeom: number
  readonly ballRadius = 0.105
  readonly volleyball = true
  steps = 0
  active = true
  returnActive = false
  crossings: ExchangeCrossing[] = []
  private touches: { step: number; names: string[] }[] = []
  firstContacts: Record<string, Contact> = {}
  crossing: Crossing | null = null
  lastSenderStep: number | null = null
  firstFloor: Contact | null = null
  senderHands = new Set<string>()
  holdBothSteps = 0
  minFeet = [2, 2]
  peakTiltRad = [0, 0]
  minPelvisHeightM = [2, 2]
  endPads = [0, 0]
  feet = [2, 2]
  peakBallHeightM = 0
  private prev: number[] = []
  private freeSamples: number[][] = []
  constructor(
    private engine: Engine,
    xml: string,
    raw: G1Spec,
    readonly contract: Contract,
  ) {
    this.spec = validateG1Spec(raw)
    this.m = engine.MjModel.from_xml_string(xml)
    this.d = new engine.MjData(this.m)
    try {
      const m = this.m,
        s = this.spec
      if (m.nq !== 79 || m.nv !== 76 || m.nu !== 58 || m.neq !== 0 || !near(m.opt.timestep, 0.002))
        throw Error('Unexpected paired pass model.')
      for (let i = 0; i < 58; i++) {
        const j = i % 29,
          p = i < 29 ? 'a_' : 'b_',
          joint = m.actuator_trnid[2 * i]
        if (
          engine.mj_id2name(m, 3, joint) !== p + s.jointNames[j] ||
          engine.mj_id2name(m, 19, i) !== p + s.actuatorNames[j] ||
          m.jnt_qposadr[joint] !== s.qposIndices[j] + (i < 29 ? 0 : 36) ||
          m.jnt_dofadr[joint] !== s.dofIndices[j] + (i < 29 ? 0 : 35) ||
          !m.actuator_ctrllimited[i] ||
          !m.actuator_forcelimited[i] ||
          m.actuator_trntype[i] !== 0 ||
          m.jnt_type[joint] !== 3 ||
          m.actuator_gaintype[i] !== 0 ||
          m.actuator_biastype[i] !== 1 ||
          !near(m.actuator_gainprm[i * 10], s.kp[j]) ||
          !near(m.actuator_biasprm[i * 10 + 1], -s.kp[j]) ||
          !near(m.actuator_biasprm[i * 10 + 2], -s.kd[j]) ||
          !near(m.actuator_ctrlrange[2 * i], s.controlMin[j]) ||
          !near(m.actuator_ctrlrange[2 * i + 1], s.controlMax[j]) ||
          !near(m.actuator_forcerange[2 * i], s.forceMin[j]) ||
          !near(m.actuator_forcerange[2 * i + 1], s.forceMax[j]) ||
          [contract.initial.ctrl, contract.targets.swing, contract.targets.home].some(
            (q) => q[i] < s.controlMin[j] || q[i] > s.controlMax[j],
          )
        )
          throw Error('Original G1 servo limits mismatch.')
      }
      for (const p of ['a_', 'b_']) {
        for (const n of s.renderedBodies) {
          const id = engine.mj_name2id(m, 1, p + n)
          if (id < 1) throw Error('Missing G1 link.')
          this.bodies.set(p + n, id)
        }
        for (const side of ['left', 'right'] as const) {
          const g = new Set(s.footGroups[side].map((n) => engine.mj_name2id(m, 5, p + n)))
          const name = p + side + '_rubber_hand_contact',
            id = engine.mj_name2id(m, 5, name)
          if (g.size !== 4 || g.has(-1) || id < 0) throw Error('Missing physical pads or hands.')
          this.padGroups.push(g)
          this.hands.set(id, name)
        }
      }
      this.floor = engine.mj_name2id(m, 5, 'floor')
      this.ballGeom = engine.mj_name2id(m, 5, 'practice_ball')
      if (
        this.floor < 0 ||
        this.ballGeom < 0 ||
        engine.mj_name2id(m, 5, 'net_ball_surface') < 0 ||
        this.bodies.size !== 60
      )
        throw Error('Missing physical court.')
      if (
        !near(m.geom_size[this.ballGeom * 3], 0.105) ||
        !near(m.body_mass[m.geom_bodyid[this.ballGeom]], 0.27) ||
        !near(m.opt.gravity[2], -9.81) ||
        m.opt.gravity[0] !== 0 ||
        m.opt.gravity[1] !== 0
      )
        throw Error('Physical volleyball or Earth gravity mismatch.')
      const index = Array.from(m.pair_geom1 as Int32Array).findIndex(
        (a, i) =>
          (a === this.floor && m.pair_geom2[i] === this.ballGeom) ||
          (a === this.ballGeom && m.pair_geom2[i] === this.floor),
      )
      if (index < 0 || m.pair_solref[index * 2] !== -116000 || m.pair_solref[index * 2 + 1] !== -63)
        throw Error('Ball-floor calibration pair missing.')
      for (const [i, v] of [
        [44, -1.9],
        [51, -1.9],
        [47, 1.5],
        [54, 1.5],
      ])
        if (v < this.spec.controlMin[i % 29] || v > this.spec.controlMax[i % 29])
          throw Error('Return pose exceeds servo bounds.')
      this.reset(true)
    } catch (e) {
      this.d.delete()
      this.m.delete()
      throw e
    }
  }
  /** Separate diagnostic data; never modifies the active gameplay state. */
  probeFloor(height = 1) {
    const d = new this.engine.MjData(this.m),
      force = new this.engine.DoubleBuffer(6)
    let first = 0,
      last = 0,
      peak = 0,
      peakForce = 0,
      post: number | null = null
    try {
      d.qpos.set(this.contract.initial.qpos)
      d.qvel.set(this.contract.initial.qvel)
      d.ctrl.set(this.contract.initial.ctrl)
      d.qpos.set([1.8, 0.7, height + this.ballRadius], 72)
      d.qvel.fill(0, 70)
      this.engine.mj_forward(this.m, d)
      for (let step = 1; step <= 1000; step++) {
        this.engine.mj_step(this.m, d)
        const contacts = d.contact
        let touch = false
        try {
          for (let i = 0; i < d.ncon; i++) {
            const ct = contacts.get(i)!,
              a = ct.geom[0],
              b = ct.geom[1],
              actual = ct.dist <= 0
            ct.delete()
            if (
              actual &&
              ((a === this.ballGeom && b === this.floor) || (b === this.ballGeom && a === this.floor))
            ) {
              touch = true
              this.engine.mj_contactForce(this.m, d, i, force)
              peakForce = Math.max(peakForce, force.GetView()[0])
            }
          }
        } finally {
          contacts.delete()
        }
        if (touch) {
          if (!first) first = step
          last = step
        } else if (first) {
          post ??= d.qvel[72]
          peak = Math.max(peak, d.qpos[74] - this.ballRadius)
          if (d.qvel[72] < 0) break
        }
      }
      const warning = d.warning
      for (let i = 0; i < warning.size(); i++)
        if (warning.get(i)!.number) throw Error('Invalid floor probe.')
      if (!first || !last || post === null) throw Error('Floor probe did not complete.')
      return {
        dropHeightM: height,
        reboundM: peak,
        peakSampledNormalForceN: peakForce,
        firstContactStep: first,
        lastContactStep: last,
        postVelocityMps: post,
        matchedNominalSpec: peak >= 0.6 && peak <= 0.66 && peakForce >= 387.5 && peakForce <= 402.5,
      }
    } finally {
      force.delete()
      d.delete()
    }
  }
  get ball() {
    return Array.from(this.d.qpos.slice(72, 75)) as [number, number, number]
  }
  get time() {
    return this.steps * 0.002
  }
  get finished() {
    return this.steps === this.contract.steps
  }
  get receiverHands() {
    if (!this.crossing || this.lastSenderStep === null) return []
    const gap = this.lastSenderStep
    return [...this.hands.values()].filter(
      (n) =>
        n.startsWith('b_') &&
        this.firstContacts[n]?.step > this.crossing!.step &&
        this.firstContacts[n].step - gap >= 5 &&
        (!this.firstFloor || this.firstContacts[n].step < this.firstFloor.step),
    )
  }
  private flight(lo: number | null, hi: number | null) {
    if (lo === null || hi === null || hi <= lo) return null
    const runs: number[][][] = []
    for (const p of this.freeSamples) {
      if (p[0] <= lo || p[0] >= hi) continue
      const last = runs.at(-1)
      if (!last || p[0] !== last.at(-1)![0] + 1) runs.push([])
      runs.at(-1)!.push(p)
    }
    const a = runs.sort((x, y) => y.length - x.length)[0]
    if (!a || a.length < 5) return null
    const avgT = a.reduce((sum, p) => sum + p[0] * 0.002, 0) / a.length,
      avgV = a.reduce((sum, p) => sum + p[1], 0) / a.length
    const accel =
      a.reduce((sum, p) => sum + (p[0] * 0.002 - avgT) * (p[1] - avgV), 0) /
      a.reduce((sum, p) => sum + (p[0] * 0.002 - avgT) ** 2, 0)
    return {
      firstStep: a[0][0],
      lastStep: a.at(-1)![0],
      samples: a.length,
      seconds: (a.at(-1)![0] - a[0][0]) * 0.002,
      accelerationMps2: accel,
      verticalVelocityMps: [a[0][1], a.at(-1)![1]],
      verticalPositionM: [a[0][2], a.at(-1)![2]],
      gravityVerified: Math.abs(accel + 9.81) < 0.02,
    }
  }
  get freeFlight() {
    if (this.lastSenderStep === null || !this.receiverHands.length) return null
    return this.flight(
      this.lastSenderStep,
      Math.min(...this.receiverHands.map((n) => this.firstContacts[n].step)),
    )
  }
  get exchange() {
    const first = this.crossings[0],
      second = this.crossings[1],
      a = ['a_left_rubber_hand_contact', 'a_right_rubber_hand_contact'],
      b = ['b_left_rubber_hand_contact', 'b_right_rubber_hand_contact']
    const firstB = Math.min(...b.map((n) => this.firstContacts[n]?.step ?? Infinity))
    const lastA = Math.max(
      ...this.touches
        .filter((t) => t.step < firstB && t.names.some((n) => a.includes(n)))
        .map((t) => t.step),
      -Infinity,
    )
    const firstA = Math.min(
      ...this.touches
        .filter((t) => t.step > firstB && t.names.some((n) => a.includes(n)))
        .map((t) => t.step),
      Infinity,
    )
    const lastB = Math.max(
      ...this.touches
        .filter((t) => t.step < firstA && t.names.some((n) => b.includes(n)))
        .map((t) => t.step),
      -Infinity,
    )
    const optional = (n: number) => (Number.isFinite(n) ? n : null)
    const outbound = this.flight(optional(lastA), optional(firstB)),
      returned = this.flight(optional(lastB), optional(firstA))
    const bothSender = a.every((n) =>
      this.touches.some(
        (t) =>
          t.step >= Math.round(this.contract.timing.hold / 0.002) &&
          t.step < firstB &&
          t.names.includes(n),
      ),
    )
    const bothReceiver =
      Number.isFinite(firstA) &&
      b.every((n) => this.firstContacts[n]?.step >= firstB && this.firstContacts[n].step < firstA)
    const success = !!(
      this.recovered &&
      first &&
      second &&
      first.direction === 'toCoral' &&
      second.direction === 'toBlue' &&
      first.clean &&
      second.clean &&
      first.step < firstB &&
      firstB < second.step &&
      bothSender &&
      bothReceiver &&
      outbound?.gravityVerified &&
      returned?.gravityVerified &&
      this.firstFloor &&
      this.firstFloor.step > second.step &&
      this.firstFloor.position[0] >= -2.05 &&
      this.firstFloor.position[0] < 0 &&
      Math.abs(this.firstFloor.position[1]) <= 1.1
    )
    return {
      returnActive: this.returnActive,
      success,
      crossings: this.crossings,
      bothSenderHands: bothSender,
      bothReceiverHands: bothReceiver,
      lastSenderBeforeReceiverStep: optional(lastA),
      firstReceiverStep: optional(firstB),
      lastReceiverBeforeSenderStep: optional(lastB),
      firstSenderAfterReceiverStep: optional(firstA),
      outboundFreeFlight: outbound,
      returnFreeFlight: returned,
    }
  }
  get recovered() {
    return (
      this.finished &&
      this.minFeet.every((n) => n === 2) &&
      Math.max(...this.peakTiltRad) < 0.16 &&
      Math.min(...this.minPelvisHeightM) > 0.65 &&
      Math.min(...this.endPads) >= 6 &&
      [2, 38].every((q) => Math.abs(this.d.qpos[q] - 0.792) < 0.015)
    )
  }
  get success() {
    if (this.returnActive) return this.exchange.success
    return !!(
      this.recovered &&
      this.crossing?.clean &&
      this.receiverHands.length === 2 &&
      this.freeFlight?.gravityVerified &&
      this.firstFloor &&
      this.firstFloor.position[0] > 0 &&
      this.firstFloor.position[0] <= 2.05 &&
      Math.abs(this.firstFloor.position[1]) <= 1.1
    )
  }
  reset(active: boolean, returnActive = false) {
    this.engine.mj_resetData(this.m, this.d)
    this.d.qpos.set(this.contract.initial.qpos)
    this.d.qvel.set(this.contract.initial.qvel)
    this.d.ctrl.set(this.contract.initial.ctrl)
    this.engine.mj_forward(this.m, this.d)
    this.steps = 0
    this.active = active
    this.returnActive = returnActive
    this.crossings = []
    this.touches = []
    this.firstContacts = {}
    this.crossing = null
    this.firstFloor = null
    this.lastSenderStep = null
    this.senderHands.clear()
    this.holdBothSteps = 0
    this.minFeet = [2, 2]
    this.peakTiltRad = [0, 0]
    this.minPelvisHeightM = [2, 2]
    this.endPads = [0, 0]
    this.feet = [2, 2]
    this.peakBallHeightM = this.ball[2]
    this.prev = this.ball
    this.freeSamples = []
  }
  step() {
    if (this.finished) return
    const t = this.time,
      c = this.contract,
      r = c.initial.ctrl,
      s = this.active ? c.targets.swing : r,
      h = c.targets.home,
      s1 = cubic((t - c.timing.hold) / c.timing.swing),
      s2 = cubic(t - c.timing.recoverReady),
      s3 = cubic((t - c.timing.recoverHome) / 1.5)
    const ctrl = r.map((v, i) => ((v + (s[i] - v) * s1) * (1 - s2) + v * s2) * (1 - s3) + h[i] * s3)
    if (this.returnActive) {
      const r1 = cubic((t - 1.3) / 0.3),
        r2 = cubic((t - 2.15) / 0.8)
      for (let i = 29; i < 58; i++) {
        const v = r[i],
          target = i === 44 || i === 51 ? -1.9 : i === 47 || i === 54 ? 1.5 : v
        ctrl[i] = ((v + (target - v) * r1) * (1 - r2) + v * r2) * (1 - s3) + h[i] * s3
      }
    }
    this.d.ctrl.set(ctrl)
    this.engine.mj_step(this.m, this.d)
    this.steps++
    if (
      !this.d.qpos.every(Number.isFinite) ||
      !this.d.qvel.every(Number.isFinite) ||
      !near(this.d.time, this.time)
    )
      throw Error('Invalid solver run; reset.')
    for (let i = 0; i < 58; i++)
      if (
        !Number.isFinite(this.d.actuator_force[i]) ||
        this.d.actuator_force[i] < this.spec.forceMin[i % 29] - 0.001 ||
        this.d.actuator_force[i] > this.spec.forceMax[i % 29] + 0.001
      )
        throw Error('Original force limit exceeded.')
    let ballContact = false
    const pos = this.ball,
      pads = new Set<number>(),
      sender = new Set<string>(),
      handTouches = new Set<string>(),
      contacts = this.d.contact
    try {
      for (let i = 0; i < this.d.ncon; i++) {
        const ct = contacts.get(i)!,
          a = ct.geom[0],
          b = ct.geom[1],
          touch = ct.dist <= 0
        ct.delete()
        if (a === this.ballGeom || b === this.ballGeom) ballContact = true
        if (!touch) continue
        if (a === this.floor || b === this.floor) {
          pads.add(a)
          pads.add(b)
        }
        if (a === this.ballGeom || b === this.ballGeom) {
          const other = a === this.ballGeom ? b : a,
            name =
              this.m.name_geomadr[other] < 0 || this.m.names[this.m.name_geomadr[other]] === 0
                ? 'unnamed-geom-' + other
                : this.engine.mj_id2name(this.m, 5, other)
          this.firstContacts[name] ??= { step: this.steps, position: pos }
          if (this.hands.has(other)) {
            handTouches.add(name)
            if (name.startsWith('a_')) sender.add(name)
          }
          if (other === this.floor) this.firstFloor ??= { step: this.steps, position: pos }
        }
      }
    } finally {
      contacts.delete()
    }
    if (handTouches.size) this.touches.push({ step: this.steps, names: [...handTouches] })
    if (!ballContact) this.freeSamples.push([this.steps, this.d.qvel[72], pos[2]])
    if (t < c.timing.hold && sender.size === 2) this.holdBothSteps++
    if (t >= c.timing.hold && sender.size) {
      for (const n of sender) this.senderHands.add(n)
      this.lastSenderStep = this.steps
    }
    if ((this.prev[0] < 0 && pos[0] >= 0) || (this.prev[0] > 0 && pos[0] <= 0)) {
      const f = -this.prev[0] / (pos[0] - this.prev[0]),
        at = this.prev.map((v, i) => v + (pos[i] - v) * f)
      this.crossings.push({
        step: this.steps,
        position: at,
        direction: pos[0] > this.prev[0] ? 'toCoral' : 'toBlue',
        clean:
          at[2] > c.gate.railTopM + c.ballRadiusM &&
          Math.abs(at[1]) <= c.gate.halfCourtWidthM - c.ballRadiusM &&
          !Object.keys(this.firstContacts).some((n) => n.startsWith('net_')) &&
          !this.firstFloor,
      })
      if (!this.crossing && pos[0] > this.prev[0])
        this.crossing = {
          step: this.steps,
          position: at,
          lastSenderStep: this.lastSenderStep,
          clean:
            at[2] > c.gate.railTopM + c.ballRadiusM &&
            Math.abs(at[1]) <= c.gate.halfCourtWidthM - c.ballRadiusM &&
            this.senderHands.size === 2 &&
            this.lastSenderStep !== null &&
            !Object.keys(this.firstContacts).some((n) => n.startsWith('net_')) &&
            !this.firstFloor,
        }
    }
    this.prev = pos
    this.peakBallHeightM = Math.max(this.peakBallHeightM, pos[2])
    for (let j = 0; j < 2; j++) {
      const groups = this.padGroups.slice(j * 2, j * 2 + 2),
        q = j * 36
      this.feet[j] = groups.filter((g) => [...g].some((id) => pads.has(id))).length
      this.minFeet[j] = Math.min(this.minFeet[j], this.feet[j])
      this.endPads[j] = groups.reduce((n, g) => n + [...g].filter((id) => pads.has(id)).length, 0)
      this.peakTiltRad[j] = Math.max(
        this.peakTiltRad[j],
        2 * Math.asin(Math.min(1, Math.hypot(this.d.qpos[q + 4], this.d.qpos[q + 5]))),
      )
      this.minPelvisHeightM[j] = Math.min(this.minPelvisHeightM[j], this.d.qpos[q + 2])
    }
    if (this.finished) {
      const warning = this.d.warning
      for (let i = 0; i < warning.size(); i++) {
        // Binding returns borrowed MjData warning storage; don't delete it.
        if (warning.get(i)!.number) throw Error('MuJoCo warning; trial invalid.')
      }
    }
  }
  report() {
    return {
      active: this.active,
      exchange: this.exchange,
      valid: this.finished,
      success: this.success,
      recovered: this.recovered,
      steps: this.steps,
      holdBothSteps: this.holdBothSteps,
      senderHands: [...this.senderHands].sort(),
      crossing: this.crossing,
      receiverHands: this.receiverHands,
      lastSenderStep: this.lastSenderStep,
      firstContacts: this.firstContacts,
      firstFloor: this.firstFloor,
      freeFlight: this.freeFlight,
      peakBallHeightM: this.peakBallHeightM,
      minFeet: this.minFeet,
      peakTiltRad: this.peakTiltRad,
      minPelvisHeightM: this.minPelvisHeightM,
      endPads: this.endPads,
      endPelvisHeightM: [this.d.qpos[2], this.d.qpos[38]],
    }
  }
  dispose() {
    this.d.delete()
    this.m.delete()
  }
}
