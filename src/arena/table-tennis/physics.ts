import type { MjData, MjModel } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import {
  TABLE,
  type Case,
  type ColdContract,
  type Frame,
  type GeomMeta,
  type PhysicalResult,
  type RenderMeta,
} from './contract'
const {
  physicsDt: dt,
  height: tableZ,
  centerY: tableY,
  ballRadius: radius,
  width,
  length,
  netHeight,
} = TABLE
const near = tableY - length / 2,
  far = tableY + length / 2,
  netZ = tableZ + netHeight,
  dragC = 0.5 * 1.225 * 0.47 * Math.PI * radius ** 2
const norm = (x: number[]) => Math.hypot(...x),
  sub = (x: number[], y: number[]) => x.map((v, i) => v - y[i]),
  clamp = (x: number, l: number, h: number) => Math.min(h, Math.max(l, x)),
  smooth = (x: number) => {
    x = clamp(x, 0, 1)
    return x * x * (3 - 2 * x)
  }
const rot = ([w, x, y, z]: number[]) => [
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
const mul = (R: number[], v: number[]) => [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ],
  local = (R: number[], v: number[]) => [
    R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
    R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
    R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
  ]
const relative = (A: number[], B: number[]) =>
  Array.from({ length: 9 }, (_, k) => {
    const i = Math.floor(k / 3),
      j = k % 3
    return A[i] * B[j] + A[3 + i] * B[3 + j] + A[6 + i] * B[6 + j]
  })
const angle = (A: number[], B: number[]) =>
  Math.acos(clamp((A.reduce((s, v, i) => s + v * B[i], 0) - 1) / 2, -1, 1))
type Bounce = { t: number; position: number[] }
type Actor = (obs: Float32Array) => Promise<Float32Array>
/** The browser worker executes the real measured cold setup only. No future
 * trajectory, pose animation, synthetic collision or score is consumed. */
export class TableTennisPhysics {
  private qadr: number[]
  private vadr: number[]
  private acts: number[]
  private fingers: Record<string, number>
  private wrist: number
  private racket: number
  private ballBody: number
  private handle: number
  private floor: number
  private ball: number
  private table: number
  private center: number
  private names: string[]
  private hand: Set<number>
  private rackets: Set<number>
  private hits: Set<number>
  private net: Set<number>
  private equipment: Set<number>
  private controls: { a: number; lo: number; hi: number }[]
  private forceLimits: number[]
  private geomRoles: Uint8Array
  private handGroups: Uint8Array
  private current?: Case
  private params: number[] = []
  private prior = new Float32Array(29)
  private prev: number[] = []
  private last: number[] = []
  private rel0: number[] = []
  private R0: number[] = []
  private incoming: number | null = null
  private outgoing: number | null = null
  private inBounce: Bounce[] = []
  private outBounce: Bounce[] = []
  private hit = false
  private active = false
  private hitTime = 0
  private episodes = 0
  private priorPaddle = false
  private priorTable = false
  private netHit = false
  private illegal = false
  private equipmentTouch = false
  private lostFloor = false
  private nonhand = false
  private longest = 0
  private continuous = 0
  private drift = 0
  private gripAngle = 0
  private tilt = 0
  private force = 0
  private valid = true
  private landed = false
  private bouncePre: number | null = null
  private restitution: (number | null)[] = []
  tick = 0
  finished = false
  private profiling = false
  private profileTimes = { actorMs: 0, solverMs: 0, gateMs: 0, sampleMs: 0 }
  enableProfiling() {
    this.profiling = true
    this.profileTimes = { actorMs: 0, solverMs: 0, gateMs: 0, sampleMs: 0 }
  }
  profile() {
    return { ...this.profileTimes, ticks: this.tick }
  }
  constructor(
    private engine: Engine,
    readonly m: MjModel,
    readonly d: MjData,
    private contract: ColdContract,
    private actor: Actor,
  ) {
    if (
      m.nq !== 64 ||
      m.nv !== 61 ||
      m.nu !== 43 ||
      m.neq !== 0 ||
      m.opt.timestep !== dt ||
      !Array.from(m.actuator_forcelimited).every(Boolean)
    )
      throw Error('Unexpected actual G1 table-tennis physical model')
    const id = (kind: number, n: string) => {
      const i = engine.mj_name2id(m, kind, n)
      if (i < 0) throw Error('Missing physical name ' + n)
      return i
    }
    this.qadr = contract.actorJointNames.map((n) => m.jnt_qposadr[id(3, n)])
    this.vadr = contract.actorJointNames.map((n) => m.jnt_dofadr[id(3, n)])
    this.acts = contract.actorJointNames.map((n) => id(19, n))
    this.fingers = Object.fromEntries(
      Object.keys(contract.initialMeasuredMovingGripState.fingerTargets).map((n) => [n, id(19, n)]),
    )
    if (
      new Set(this.acts).size !== 29 ||
      Object.keys(this.fingers).length !== 14 ||
      Object.values(this.fingers).some((i) => this.acts.includes(i))
    )
      throw Error('Incompatible actuator maps')
    this.wrist = id(1, 'right_wrist_yaw_link')
    this.racket = id(1, 'sports_racket')
    this.ballBody = id(1, 'sports_ball')
    this.handle = id(5, 'racket_handle')
    this.floor = id(5, 'floor')
    this.ball = id(5, 'table_tennis_ball')
    this.table = id(5, 'tabletop')
    this.center = id(6, 'racket_center')
    const forceRange = m.actuator_forcerange
    this.forceLimits = Array.from({ length: m.nu }, (_, i) =>
      Math.max(Math.abs(forceRange[2 * i]), Math.abs(forceRange[2 * i + 1])),
    )
    this.names = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i) || '')
    this.hand = new Set(
      this.names.flatMap((n, i) =>
        n.startsWith('right_articulated_palm') || n.startsWith('right_hand_') ? [i] : [],
      ),
    )
    this.rackets = new Set(this.names.flatMap((_, i) => (m.geom_bodyid[i] === this.racket ? [i] : [])))
    this.hits = new Set(['paddle_red', 'paddle_black'].map((n) => id(5, n)))
    this.net = new Set(['table_net', 'table_net_post_0', 'table_net_post_1'].map((n) => id(5, n)))
    this.equipment = new Set([
      this.table,
      ...this.net,
      ...Array.from({ length: 4 }, (_, i) => id(5, 'table_leg_' + i)),
    ])
    this.geomRoles = new Uint8Array(m.ngeom)
    this.handGroups = new Uint8Array(m.ngeom)
    for (let i = 0; i < m.ngeom; i++) {
      this.geomRoles[i] =
        (i === this.ball ? 1 : 0) |
        (i === this.table ? 2 : 0) |
        (this.net.has(i) ? 4 : 0) |
        (this.equipment.has(i) ? 8 : 0) |
        (this.rackets.has(i) ? 16 : 0) |
        (this.hand.has(i) ? 32 : 0) |
        (i === this.floor ? 64 : 0) |
        (this.hits.has(i) ? 128 : 0)
      if (this.hand.has(i)) {
        const n = this.names[i]
        this.handGroups[i] = n.includes('palm')
          ? 1
          : n.includes('thumb')
            ? 2
            : n.includes('index')
              ? 4
              : 8
      }
    }

    this.controls = [
      'right_wrist_yaw_joint',
      'right_wrist_roll_joint',
      'right_wrist_pitch_joint',
      'right_elbow_joint',
      'right_shoulder_pitch_joint',
      'left_shoulder_pitch_joint',
      'waist_pitch_joint',
      'left_hip_pitch_joint',
      'right_hip_pitch_joint',
      'right_shoulder_roll_joint',
      'right_shoulder_yaw_joint',
    ].map((n) => {
      const a = id(19, n),
        j = id(3, n)
      return { a, lo: m.jnt_range[2 * j], hi: m.jnt_range[2 * j + 1] }
    })
  }
  private pose(): [number[], number[]] {
    const matrices = this.d.xmat as Float64Array,
      positions = this.d.xpos as Float64Array,
      w = Array.from(matrices.subarray(this.wrist * 9, this.wrist * 9 + 9)),
      r = Array.from(matrices.subarray(this.racket * 9, this.racket * 9 + 9)),
      rp = Array.from(positions.subarray(this.racket * 3, this.racket * 3 + 3)),
      wp = Array.from(positions.subarray(this.wrist * 3, this.wrist * 3 + 3))
    return [
      local(
        w,
        rp.map((v, i) => v + mul(r, [0.0285, 0, 0])[i] - wp[i]),
      ),
      relative(w, r),
    ]
  }
  reset(c: Case, passive: boolean) {
    const d = this.d
    this.current = c
    this.params = passive ? c.passive : c.active
    this.engine.mj_resetData(this.m, d)
    d.qpos.set(c.initial.qpos)
    d.qvel.set(c.initial.qvel)
    d.ctrl.set(c.initial.ctrl)
    d.qpos.set(c.feed.position, 57)
    d.qpos.set([1, 0, 0, 0], 60)
    d.qvel.set([...c.feed.velocity, 0, 0, 0], 55)
    this.engine.mj_forward(this.m, d)
    this.prior = Float32Array.from(c.initial.prior)
    this.prev = Array.from(d.qpos.slice(57, 60) as Float64Array)
    this.last = Array.from(d.site_xpos.slice(this.center * 3, this.center * 3 + 3) as Float64Array)
    ;[this.rel0, this.R0] = this.pose()
    this.tick = 0
    this.finished = false
    this.incoming = this.outgoing = null
    this.inBounce = []
    this.outBounce = []
    this.hit =
      this.active =
      this.priorPaddle =
      this.priorTable =
      this.netHit =
      this.illegal =
      this.equipmentTouch =
      this.lostFloor =
      this.nonhand =
      this.landed =
        false
    this.hitTime =
      this.episodes =
      this.longest =
      this.continuous =
      this.drift =
      this.gripAngle =
      this.tilt =
      this.force =
        0
    this.valid = true
    this.bouncePre = null
    this.restitution = []
  }
  private async control(t: number) {
    const d = this.d,
      R = rot(Array.from(d.qpos.slice(3, 7) as Float64Array)),
      p = this.contract
    const obs = new Float32Array([
      ...d.qvel.slice(3, 6),
      ...local(R, [0, 0, -1]),
      0,
      0,
      0,
      0,
      0,
      ...this.qadr.map((q, i) => d.qpos[q] - Math.fround(p.defaultJointPos[i])),
      ...this.vadr.map((q) => d.qvel[q]),
      ...this.prior,
    ])
    const raw = await this.actor(obs)
    if (raw.length !== 29 || raw.some((x) => !Number.isFinite(x)))
      throw Error('Invalid actual actor output')
    this.prior = Float32Array.from(raw)
    for (let i = 0; i < 29; i++)
      d.ctrl[this.acts[i]] = Math.fround(
        Math.fround(p.defaultJointPos[i]) + Math.fround(Math.fround(p.actionScale[i]) * raw[i]),
      )
    for (const [name, i] of Object.entries(this.fingers))
      d.ctrl[i] = this.current!.initial.fingerTargets[name]
    const [
        yaw,
        roll,
        pitch,
        elbow,
        shoulder,
        delay,
        duration,
        left = 0,
        waist = 0,
        hip = 0,
        sroll = 0,
        syaw = 0,
      ] = this.params,
      wind = smooth(t / 0.25),
      swing = smooth((t - delay) / duration),
      recover = 1 - smooth((t - 0.95) / 0.75),
      values = [
        yaw * wind,
        roll * swing,
        pitch * swing,
        elbow * swing,
        shoulder * swing,
        left * swing,
        waist * swing,
        hip * swing,
        hip * swing,
        sroll * swing,
        syaw * swing,
      ]
    for (let i = 0; i < this.controls.length; i++) {
      const c = this.controls[i]
      if (values[i] !== 0) d.ctrl[c.a] = clamp(d.ctrl[c.a] + values[i] * recover, c.lo, c.hi)
    }
  }
  private step(t: number) {
    const d = this.d,
      m = this.m,
      qvelBefore = d.qvel as Float64Array,
      v = Array.from(qvelBefore.subarray(55, 58)),
      preVz = v[2],
      speedV = norm(v),
      xfrc = d.xfrc_applied as Float64Array
    for (let i = 0; i < 3; i++) {
      xfrc[6 * this.ballBody + i] = -dragC * speedV * v[i]
      xfrc[6 * this.ballBody + 3 + i] = -1e-8 * qvelBefore[58 + i]
    }
    const solverStart = this.profiling ? performance.now() : 0
    this.engine.mj_step(m, d)
    const gateStart = this.profiling ? performance.now() : 0
    if (this.profiling) this.profileTimes.solverMs += gateStart - solverStart
    // Acquire one live WASM view per array after stepping. Do not retain a
    // memory view across solver calls or skip any contact/force/finite checks.
    const qpos = d.qpos as Float64Array,
      qvel = d.qvel as Float64Array,
      sitePos = d.site_xpos as Float64Array,
      pos = Array.from(qpos.subarray(57, 60)),
      r = Array.from(sitePos.subarray(this.center * 3, this.center * 3 + 3)),
      rv = sub(r, this.last).map((x) => x / dt),
      speed = norm(rv)
    this.last = r
    let gripMask = 0
    let paddleContact = false,
      tableContact = false
    const contacts = d.contact
    try {
      for (let i = 0, count = d.ncon; i < count; i++) {
        const ct = contacts.get(i)
        if (!ct) throw Error('Missing MuJoCo contact')
        const a = ct.geom1,
          b = ct.geom2,
          dist = ct.dist
        let vertical = 0
        if ((a === this.ball || b === this.ball) && (a === this.table || b === this.table))
          vertical = Math.abs(ct.frame[2])
        ct.delete()
        if (dist > 0) continue
        // All contact records are still read from the actual solver. Precomputed
        // immutable roles avoid closures/Set allocations for unrelated pairs.
        const roleA = this.geomRoles[a],
          roleB = this.geomRoles[b],
          pair = roleA | roleB
        if ((pair & (1 | 8 | 16)) === 0) continue
        if (pair & 1) {
          if (pair & 4) this.netHit = true
          else if (pair & 2) {
            if (
              vertical > 0.8 &&
              pos[2] >= tableZ - 0.005 &&
              Math.abs(pos[0]) <= width / 2 + 0.02 &&
              near - 0.02 <= pos[1] &&
              pos[1] <= far + 0.02
            ) {
              tableContact = true
              if (!this.priorTable) {
                this.bouncePre = -preVz
                ;(this.hit ? this.outBounce : this.inBounce).push({ t: d.time, position: pos.slice() })
              }
            } else this.illegal = true
          } else if (pair & 128) paddleContact = true
          else if (pair & 64) this.landed = true
          else this.illegal = true
        } else if (pair & 8) this.equipmentTouch = true
        if (pair & 16) {
          if (pair & 64) this.lostFloor = true
          if ((a === this.handle || b === this.handle) && pair & 32)
            gripMask |= this.handGroups[roleA & 32 ? a : b]
          else if (!(pair & 32) && !(pair & 1)) this.nonhand = true
        }
      }
    } finally {
      contacts.delete()
    }
    if (paddleContact && !this.priorPaddle) {
      this.episodes++
      if (!this.hit) {
        this.hit = true
        this.active = speed > 0.25 && 0.1 < t && t < 1
        this.hitTime = d.time
      }
    }
    if (this.priorTable && !tableContact && this.bouncePre !== null) {
      this.restitution.push(this.bouncePre > 0 ? qvel[57] / this.bouncePre : null)
      this.bouncePre = null
    }
    this.priorPaddle = paddleContact
    this.priorTable = tableContact
    if (!this.hit && this.incoming === null && this.prev[1] > tableY && pos[1] <= tableY) {
      const f = (tableY - this.prev[1]) / (pos[1] - this.prev[1])
      this.incoming = this.prev[2] + f * (pos[2] - this.prev[2]) - netZ - radius
    }
    if (
      this.hit &&
      !this.outBounce.length &&
      !this.landed &&
      this.outgoing === null &&
      this.prev[1] < tableY &&
      pos[1] >= tableY
    ) {
      const f = (tableY - this.prev[1]) / (pos[1] - this.prev[1])
      this.outgoing = this.prev[2] + f * (pos[2] - this.prev[2]) - netZ - radius
    }
    this.prev = pos
    const [rel, R] = this.pose(),
      dr = norm(sub(rel, this.rel0)),
      ag = angle(this.R0, R)
    this.drift = Math.max(this.drift, dr)
    this.gripAngle = Math.max(this.gripAngle, ag)
    if (
      (gripMask & (gripMask - 1)) !== 0 &&
      (gripMask & 3) !== 0 &&
      !this.lostFloor &&
      !this.nonhand &&
      dr < 0.04 &&
      ag < 0.4
    ) {
      this.continuous++
      this.longest = Math.max(this.continuous, this.longest)
    } else this.continuous = 0
    this.tilt = Math.max(this.tilt, 2 * Math.asin(Math.min(1, Math.hypot(qpos[4], qpos[5]))))
    const forceArray = d.actuator_force as Float64Array
    for (let i = 0; i < this.forceLimits.length; i++)
      this.force = Math.max(this.force, Math.abs(forceArray[i]) / this.forceLimits[i])
    if (qpos[2] < 0.45 || !qpos.every(Number.isFinite)) this.valid = false
    if (this.profiling) this.profileTimes.gateMs += performance.now() - gateStart
  }
  async advance(count: number, onSample?: () => void) {
    for (let i = 0; i < count && !this.finished; i++) {
      if (this.tick % 80 === 0) {
        const t = this.profiling ? performance.now() : 0
        await this.control(this.tick * dt)
        if (this.profiling) this.profileTimes.actorMs += performance.now() - t
      }
      this.step(this.tick * dt)
      this.tick++
      if (!this.valid || this.tick >= 12000) {
        this.finished = true
        const warnings = this.d.warning
        for (let j = 0; j < warnings.size(); j++)
          if ((warnings.get(j)?.number ?? 0) > 0) this.valid = false
      }
      if (
        onSample &&
        (this.tick === Math.round(Math.round(this.tick * dt * 60) / (dt * 60)) || this.finished)
      ) {
        const t = this.profiling ? performance.now() : 0
        onSample()
        if (this.profiling) this.profileTimes.sampleMs += performance.now() - t
      }
    }
  }
  result(): PhysicalResult {
    const recovered =
        this.valid &&
        this.d.qpos[2] > 0.72 &&
        norm(Array.from(this.d.qvel.slice(0, 3) as Float64Array)) < 0.2 &&
        this.tilt < 0.25 &&
        this.force <= 1.000001,
      retained =
        !this.lostFloor &&
        !this.nonhand &&
        this.longest * dt >= 1.5 &&
        this.continuous * dt >= 0.5 &&
        this.drift < 0.045 &&
        this.gripAngle < 0.4,
      own =
        this.inBounce.length === 1 &&
        near - 0.02 <= this.inBounce[0].position[1] &&
        this.inBounce[0].position[1] < tableY &&
        this.inBounce[0].t < this.hitTime,
      opp =
        !!this.outBounce.length &&
        tableY < this.outBounce[0].position[1] &&
        this.outBounce[0].position[1] <= far + 0.02 &&
        Math.abs(this.outBounce[0].position[0]) <= width / 2 + 0.02,
      energy =
        this.restitution.length > 0 &&
        this.restitution.every((x) => x !== null && x >= 0 && x <= 1.000001),
      legal =
        this.finished &&
        energy &&
        this.active &&
        own &&
        opp &&
        this.episodes === 1 &&
        (this.incoming ?? -1) > 0 &&
        (this.outgoing ?? -1) > 0 &&
        !this.netHit &&
        !this.illegal &&
        !this.equipmentTouch &&
        retained &&
        recovered
    return {
      hit: this.hit,
      active: this.active,
      incoming: this.incoming,
      outgoing: this.outgoing,
      ownBounce: own,
      opponentBounce: opp,
      legal,
      recovered,
      retained,
      energy,
      netHit: this.netHit,
      illegalContact: this.illegal,
      equipmentTouch: this.equipmentTouch,
      strikeEpisodes: this.episodes,
      bounceCOR: this.restitution.filter((x): x is number => x !== null),
      force: this.force,
    }
  }
  frame(wallSeconds: number): Frame {
    return {
      time: this.d.time,
      wallSeconds,
      bodyPos: Float64Array.from(this.d.xpos),
      bodyQuat: Float64Array.from(this.d.xquat),
      geomPos: Float64Array.from(this.d.geom_xpos),
      geomMat: Float64Array.from(this.d.geom_xmat),
      result: this.result(),
      finished: this.finished,
    }
  }
  renderMeta(): RenderMeta {
    const m = this.m
    const bodies = Array.from({ length: m.nbody }, (_, id) => ({
      id,
      name: this.engine.mj_id2name(m, 1, id) || '',
    }))
    const ids = this.names.flatMap((n, i) =>
      /^(left|right)_(articulated_palm|hand_)/.test(n) ||
      /^table(top|_leg_|_net)|^table_tennis_ball$|^racket_handle$|^paddle_/.test(n) ||
      n === 'floor'
        ? [i]
        : [],
    )
    const geoms: GeomMeta[] = ids.map((id) => {
      const g: GeomMeta = {
        id,
        body: m.geom_bodyid[id],
        name: this.names[id],
        type: m.geom_type[id],
        size: Array.from(m.geom_size.slice(id * 3, id * 3 + 3)),
        rgba: Array.from(m.geom_rgba.slice(id * 4, id * 4 + 4)),
      }
      if (g.type === 7) {
        const i = m.geom_dataid[id]
        if (i < 0) throw Error('Missing actual articulated geom mesh')
        const av = m.mesh_vertadr[i] * 3,
          af = m.mesh_faceadr[i] * 3
        g.vertices = Array.from(m.mesh_vert.slice(av, av + m.mesh_vertnum[i] * 3))
        g.faces = Array.from(m.mesh_face.slice(af, af + m.mesh_facenum[i] * 3))
      }
      return g
    })
    const fingerBodies = bodies.filter((x) => /^(left|right)_hand_/.test(x.name)).length
    if (
      fingerBodies !== 14 ||
      geoms.filter((x) => /^(left|right)_(articulated_palm|hand_)/.test(x.name)).length !== 16
    )
      throw Error('Missing actual articulated physical fingers/palms')
    return { bodies, geoms, fingerBodies, physicsHz: Math.round(1 / dt) }
  }
}
