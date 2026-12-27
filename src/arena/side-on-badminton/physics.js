import forehandModel from './forehand.json' with { type: 'json' }

// Estimate the incoming cork at stroke time using just its measured position
// and velocity. Free flight has the same quadratic drag as the contact solver.
function observe(angle, position, velocity) {
  let [x, y, z] = position
  let [vx, vy, vz] = velocity
  for (let i = 0; i < 700; i++) {
    const k = 1 - 0.0001 * Math.hypot(vx, vy, vz)
    vx *= k
    vy *= k
    vz = k * vz - 0.0005 * 9.81
    x += vx * 0.0005
    y += vy * 0.0005
    z += vz * 0.0005
  }
  return [angle, x, y, z]
}

// Distilled by scripts/fit_forehand.py. Each candidate lead has its own
// steering prediction and score. The angular limits match the training grid.
export function predictForehand(observation, model = forehandModel) {
  const { center, scale, hidden, action, leads } = model
  const normalized = observation.map((x, i) => (x - center[i]) / scale[i])
  function evaluate(layer, x) {
    return layer.weight.map((row, i) => row.reduce((v, w, j) => v + w * x[j], layer.bias[i]))
  }
  const features = [...normalized, ...evaluate(hidden, normalized).map(Math.tanh)]
  const prediction = evaluate(action, features)
  const scores = prediction.slice(leads.length)
  const index = scores.indexOf(Math.max(...scores))
  const yaw = Math.min(0.54, Math.max(-0.42, prediction[index] * 0.24))
  // A large inward stroke pulls the robot off balance if the arm stays
  // extended. Bring the elbow back sooner, after the shuttle has left.
  const followThrough = Math.min(0.28, Math.max(0.16, 0.41 + 0.9 * yaw))
  return { yaw, lead: leads[index], followThrough }
}

/** The same actual solver and strict physical scoring gate are used by both Node
 * parity qualification and the offline browser worker. No future poses or results
 * are loaded. A generator yields only on measured nearest display ticks. */
function check(value, message = 'Invalid physical contract') {
  if (!value) throw Error(message)
}
const assert = { ok: check, equal: (a, b) => check(a === b, `Expected ${b}, got ${a}`) }
export function createSideOnPhysics(engine, m, d, p, actor, ort) {
  const probe = new engine.MjData(m),
    velBuffer = new Float64Array(6),
    jacp = new engine.DoubleBuffer(3 * 61),
    jacr = new engine.DoubleBuffer(3 * 61)
  assert.equal(m.nq, 64)
  assert.equal(m.nv, 61)
  assert.equal(m.nu, 43)
  assert.equal(m.neq, 0)
  assert.equal(m.opt.timestep, 0.0005)
  assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
  const id = (kind, n) => {
      const i = engine.mj_name2id(m, kind, n)
      assert.ok(i >= 0, n)
      return i
    },
    qadr = p.actorJointNames.map((n) => m.jnt_qposadr[id(3, n)]),
    vadr = p.actorJointNames.map((n) => m.jnt_dofadr[id(3, n)]),
    acts = p.actorJointNames.map((n) => id(19, n))
  const names = Array.from({ length: m.ngeom }, (_, i) => engine.mj_id2name(m, 5, i) || '')
  const wrist = id(1, 'right_wrist_yaw_link'),
    racket = id(1, 'sports_racket'),
    shuttle = id(1, 'sports_shuttle'),
    handle = id(5, 'racket_handle'),
    floor = id(5, 'floor'),
    center = id(6, 'racket_center'),
    cork = id(5, 'shuttle_cork'),
    face = id(5, 'racket_face')
  const hand = new Set(
      names.flatMap((n, i) =>
        n.startsWith('right_articulated_palm') || n.startsWith('right_hand_') ? [i] : [],
      ),
    ),
    racketGeoms = new Set(names.flatMap((_, i) => (m.geom_bodyid[i] === racket ? [i] : []))),
    hits = new Set([face, ...Array.from({ length: 24 }, (_, i) => id(5, 'racket_rim_' + i))]),
    shuttleGeoms = new Set([cork, id(5, 'shuttle_skirt')]),
    net = new Set(['net', 'net_post_left', 'net_post_right'].map((n) => id(5, n)))
  const fingers = Object.fromEntries(
    Object.keys(p.nominal.initialMeasuredMovingGripState.fingerTargets).map((n) => [n, id(19, n)]),
  )
  assert.equal(Object.keys(fingers).length, 14)
  const roles = [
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
  // Residual targets in radians on top of the live 50 Hz balance policy.
  // Both arms start flexed. The spare arm counters the striking shoulder.
  // Fitted offsets for the guard, hit, follow-through and recovery.
  const forehand = [
    ['right_shoulder_pitch_joint', 0.025, -2.644643, -1.94, 0.04],
    ['right_shoulder_roll_joint', -0.235, -0.021097, -0.19, -0.25],
    ['right_shoulder_yaw_joint', -0.021, 0.30006, 0.25, 0],
    ['right_elbow_joint', -1.075, -0.097038, -0.65, -1.073],
    ['right_wrist_roll_joint', 0.16, 0.030433, -0.052, 0.095],
    ['right_wrist_pitch_joint', 0, -0.403552, -0.49, 0],
    ['right_wrist_yaw_joint', 0, -0.25746, 0.09, 0],
    ['left_shoulder_pitch_joint', -0.026, 0.311837, 0.48, -0.093],
    ['left_elbow_joint', -0.28, -0.195655, -0.46, -0.35],
    ['waist_pitch_joint', -0.027, -0.065, -0.095, 0],
    ['left_hip_pitch_joint', 0, -0.05, -0.064, 0],
    ['right_hip_pitch_joint', 0, -0.05, -0.056, 0],
    ['left_knee_joint', 0, 0.02, 0.02, 0],
    ['right_knee_joint', 0, 0.015, 0.02, 0],
    ['left_ankle_pitch_joint', 0, -0.018, -0.009, 0],
    ['right_ankle_pitch_joint', 0, -0.018, -0.01, 0],
    ['waist_yaw_joint', 0, 0, 0.051, 0],
    ['waist_roll_joint', 0.024, 0.01, 0.022, 0],
    ['left_shoulder_roll_joint', 0.013, 0.06, 0.13, 0],
    ['left_shoulder_yaw_joint', 0.04, 0.05, 0.069, 0],
  ].map(([name, ready, stroke, through, guard], i) => {
    const a = id(19, name),
      j = id(3, name)
    return {
      a,
      ready,
      stroke,
      through,
      guard,
      arm: i < 9,
      racketArm: i < 7,
      steer: name === 'right_wrist_yaw_joint',
      shoulder: name === 'right_shoulder_pitch_joint',
      lo: m.jnt_range[2 * j],
      hi: m.jnt_range[2 * j + 1],
    }
  })
  const fr = m.actuator_forcerange,
    limits = Array.from({ length: m.nu }, (_, i) =>
      Math.max(Math.abs(fr[2 * i]), Math.abs(fr[2 * i + 1])),
    )
  const rot = ([w, x, y, z]) => [
      1 - 2 * (y * y + z * z),
      2 * (x * y - w * z),
      2 * (x * z + w * y),
      2 * (x * y + w * z),
      1 - 2 * (x * x + z * z),
      2 * (y * z - w * x),
      2 * (x * z - w * y),
      2 * (y * z + w * x),
      1 - 2 * (x * x + y * y),
    ],
    mul = (R, v) => [
      R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
      R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
      R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
    ],
    local = (R, v) => [
      R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
      R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
      R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
    ],
    sub = (x, y) => x.map((v, i) => v - y[i]),
    add = (x, y) => x.map((v, i) => v + y[i]),
    dot = (x, y) => x.reduce((a, v, i) => a + v * y[i], 0),
    norm = (x) => Math.hypot(...x),
    clamp = (x, l, h) => Math.min(h, Math.max(l, x)),
    smooth = (x) => {
      x = clamp(x, 0, 1)
      return x * x * (3 - 2 * x)
    },
    relative = (A, B) =>
      Array.from({ length: 9 }, (_, k) => {
        const i = Math.floor(k / 3),
          j = k % 3
        return A[i] * B[j] + A[3 + i] * B[3 + j] + A[6 + i] * B[6 + j]
      }),
    angle = (A, B) => Math.acos(clamp((dot(A, B) - 1) / 2, -1, 1))
  const frame = (data, b) => Array.from(data.xmat.slice(b * 9, b * 9 + 9)),
    pos = (data, b) => Array.from(data.xpos.slice(b * 3, b * 3 + 3))
  function pose() {
    const w = frame(d, wrist),
      r = frame(d, racket),
      rp = pos(d, racket),
      wp = pos(d, wrist)
    return [local(w, sub(add(rp, mul(r, [0.0285, 0, 0])), wp)), relative(w, r)]
  }
  function pointVelocity(data, body, point) {
    jacp.GetView().fill(0)
    jacr.GetView().fill(0)
    engine.mj_jac(m, data, jacp, jacr, point, body)
    const qv = data.qvel,
      J = jacp.GetView()
    return [0, 1, 2].map((j) => {
      let x = 0
      for (let i = 0; i < 61; i++) x += J[j * 61 + i] * qv[i]
      return x
    })
  }
  async function control(
    t,
    state,
    params,
    prior,
    stroke,
    { yaw: steering = 0, lead = 0, followThrough = 0.28 } = {},
  ) {
    const last = stroke ? d.ctrl.slice() : null
    const R = rot(Array.from(d.qpos.slice(3, 7))),
      obs = new Float32Array([
        ...d.qvel.slice(3, 6),
        ...local(R, [0, 0, -1]),
        0,
        0,
        0,
        0,
        0,
        ...qadr.map((q, i) => d.qpos[q] - Math.fround(p.defaultJointPos[i])),
        ...vadr.map((q) => d.qvel[q]),
        ...prior,
      ])
    const raw = Float32Array.from(
      (await actor.run({ obs: new ort.Tensor('float32', obs, [1, 98]) })).actions.data,
    )
    for (let i = 0; i < 29; i++)
      d.ctrl[acts[i]] = Math.fround(
        Math.fround(p.defaultJointPos[i]) + Math.fround(Math.fround(p.actionScale[i]) * raw[i]),
      )
    for (const [name, i] of Object.entries(fingers)) d.ctrl[i] = state.fingerTargets[name]
    if (stroke) {
      // An earlier shoulder start spreads the lift over more control ticks.
      // Keep the same peak time and shorten the draw by 6 rad/s of lead.
      const rise = smooth((t - (0.15635811083174384 - lead)) / (0.20316260609875872 + lead))
      const drive = smooth(t / 0.39)
      const lift = 1 - smooth(t / 0.277)
      const relax = smooth((t - 0.53) / 1.05)
      const finish = smooth((t - 0.36) / followThrough)
      const blend = 0.28 + 0.29 * smooth((t - 0.34) / 0.02)
      for (const {
        a,
        ready,
        stroke: target,
        through,
        guard,
        arm,
        racketArm,
        steer,
        shoulder,
        lo,
        hi,
      } of forehand) {
        let offset
        if (t < 0) offset = ready * smooth((t + 0.76) / 0.64)
        else if (stroke === 'passive') offset = ready
        else {
          const adjustment = steer ? steering : shoulder ? 6 * lead : 0
          const hit = racketArm
            ? ready * lift + (target + adjustment) * rise
            : ready * (1 - drive) + target * drive
          offset = ((1 - finish) * hit + finish * through) * (1 - relax) + guard * relax
        }
        const goal = clamp(d.ctrl[a] + offset, lo, hi)
        d.ctrl[a] = arm ? goal + blend * (last[a] - goal) : goal
      }
      return raw
    }
    // Keep the original controller for reproducing the frozen qualification bank.
    const [
        yaw,
        roll,
        pitch,
        elbow,
        should,
        delay,
        duration,
        left = 0,
        waist = 0,
        hip = 0,
        sroll = 0,
        syaw = 0,
      ] = params,
      wind = smooth(t / 0.25),
      swing = smooth((t - delay) / duration),
      rec = 1 - smooth((t - 0.95) / 0.75),
      values = [
        yaw * wind,
        roll * swing,
        pitch * swing,
        elbow * swing,
        should * swing,
        left * swing,
        waist * swing,
        hip * swing,
        hip * swing,
        sroll * swing,
        syaw * swing,
      ]
    for (let i = 0; i < roles.length; i++) {
      const r = roles[i]
      if (values[i] !== 0) d.ctrl[r.a] = clamp(d.ctrl[r.a] + values[i] * rec, r.lo, r.hi)
    }
    return raw
  }
  function drag(feathers) {
    const v = Array.from(d.qvel.slice(55, 58)),
      speed = norm(v),
      f = v.map((x) => -0.001 * speed * x)
    if (!feathers) engine.mj_objectVelocity(m, d, 1, shuttle, velBuffer, 0)
    const off = mul(frame(d, shuttle), [0, 0, 0.045]),
      torque = [
        off[1] * f[2] - off[2] * f[1],
        off[2] * f[0] - off[0] * f[2],
        off[0] * f[1] - off[1] * f[0],
      ]
    // The skirt damps tumbling much more than spin about the shaft. Scale
    // transverse drag with airspeed, keeping the qualification run unchanged.
    const axis = off.map((x) => x / 0.045)
    const omega = feathers ? mul(frame(d, shuttle), d.qvel.subarray(58, 61)) : velBuffer
    const spin = dot(axis, omega)
    const damping = feathers ? 0.0000125 * speed : 0
    const a = d.xfrc_applied
    for (let i = 0; i < 3; i++) {
      a[shuttle * 6 + i] = f[i]
      a[shuttle * 6 + 3 + i] = torque[i] - 0.000002 * omega[i] - damping * (omega[i] - spin * axis[i])
    }
  }
  const dt = 0.0005,
    netY = 1,
    netTop = 1.524,
    clearRadius = 0.075,
    courtX = 0.5
  function reset(c) {
    const state = c.initialMeasuredMovingGripState
    engine.mj_resetData(m, d)
    d.qpos.set(state.qpos)
    d.qvel.set(state.qvel)
    d.ctrl.set(state.ctrl)
    d.qpos.set(c.coldShuttleQpos, 57)
    d.qvel.set(c.coldShuttleQvel, 55)
    engine.mj_forward(m, d)
  }
  // Let the loaded fingers carry the free racket from the measured grip to
  // guard. Only the robot and racket enter the new reset. The lob starts cold.
  async function prepare(c) {
    const state = c.initialMeasuredMovingGripState
    reset(c)
    let prior = Float32Array.from(state.prior)
    for (let i = 0; i < 38; i++) {
      prior = await control((i - 38) * 0.02, state, [], prior, 'ready')
      for (let j = 0; j < 40; j++) engine.mj_step(m, d)
    }
    return {
      ...c,
      stance: 'ready',
      initialMeasuredMovingGripState: {
        ...state,
        prior: Array.from(prior),
        qpos: Array.from(d.qpos.slice(0, 57)),
        qvel: Array.from(d.qvel.slice(0, 55)),
        ctrl: Array.from(d.ctrl),
      },
    }
  }
  async function* run(c, label, frameHz = 60, policy = predictForehand) {
    const state = c.initialMeasuredMovingGripState,
      params = c[label + 'Params']
    reset(c)
    let prior = Float32Array.from(state.prior),
      prev = Array.from(d.qpos.slice(57, 60)),
      last = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3))
    const [rel0, R0] = pose()
    let hit = false,
      active = false,
      hitPos = null,
      firstPair = null,
      hitTime = null,
      hitSpeed = null,
      incoming = null,
      outgoing = null,
      landing = null,
      inNet = false,
      outNet = false,
      robotNet = false,
      racketNet = false,
      otherBefore = false,
      otherAfter = false,
      floorContact = false,
      nonhand = false,
      gripLong = 0,
      gripCont = 0,
      drift = 0,
      gripAngle = 0,
      tilt = 0,
      force = 0,
      valid = true,
      preState = null,
      impact = null,
      episodes = 0,
      priorImpact = false,
      passiveImpact = false,
      ratio = null
    const faceAngle = Math.atan2(-d.geom_xmat[9 * face + 3], -d.geom_xmat[9 * face])
    const correction =
      c.stance === 'ready' && label === 'active'
        ? policy(observe(faceAngle, d.qpos.subarray(57, 60), d.qvel.subarray(55, 58)))
        : undefined
    const trace = []
    for (let tick = 0; tick < 6000; tick++) {
      const t = tick * dt
      if (tick % 40 === 0)
        prior = await control(
          t,
          state,
          params,
          prior,
          c.stance === 'ready' ? label : undefined,
          correction,
        )
      if (
        !hit &&
        norm(
          sub(
            Array.from(d.qpos.slice(57, 60)),
            Array.from(d.site_xpos.slice(center * 3, center * 3 + 3)),
          ),
        ) < 0.35
      )
        preState = { qpos: Array.from(d.qpos), qvel: Array.from(d.qvel), ctrl: Array.from(d.ctrl) }
      drag(c.stance === 'ready')
      engine.mj_step(m, d)
      const ball = Array.from(d.qpos.slice(57, 60)),
        r = Array.from(d.site_xpos.slice(center * 3, center * 3 + 3)),
        rv = sub(r, last).map((x) => x / dt),
        speed = norm(rv)
      last = r
      const groups = new Set()
      let impactTouch = false
      const contacts = d.contact
      try {
        for (let i = 0; i < d.ncon; i++) {
          const ct = contacts.get(i)
          if (!ct) throw Error('Missing solver contact')
          const a = ct.geom1,
            b = ct.geom2,
            dist = ct.dist
          if (dist > 0) {
            ct.delete()
            continue
          }
          const has = (x) => a === x || b === x,
            any = (s) => s.has(a) || s.has(b)
          if (any(net) && !any(shuttleGeoms)) {
            if (any(racketGeoms)) racketNet = true
            else robotNet = true
          }
          if (any(racketGeoms)) {
            if (has(floor)) floorContact = true
            if (has(handle) && any(hand)) {
              const n = names[hand.has(a) ? a : b]
              groups.add(
                n.includes('palm')
                  ? 'palm'
                  : n.includes('thumb')
                    ? 'thumb'
                    : n.includes('index')
                      ? 'index'
                      : 'middle',
              )
            } else if (!any(hand) && !any(shuttleGeoms)) nonhand = true
          }
          if (any(shuttleGeoms)) {
            if (any(net)) {
              if (hit) outNet = true
              else inNet = true
            }
            if (!any(racketGeoms) && !any(net) && !has(floor)) {
              if (hit) otherAfter = true
              else otherBefore = true
            }
            if (any(hits)) {
              impactTouch = true
              if (!hit && preState) {
                probe.qpos.set(preState.qpos)
                probe.qvel.set(preState.qvel)
                probe.ctrl.set(preState.ctrl)
                engine.mj_forward(m, probe)
                const point = Array.from(ct.pos),
                  n = Array.from(ct.frame.slice(0, 3)).map((x) => x * (hits.has(a) ? 1 : -1)),
                  wr = frame(probe, racket),
                  ws = frame(probe, shuttle),
                  rel = sub(pointVelocity(probe, shuttle, point), pointVelocity(probe, racket, point))
                impact = {
                  normalLocal: local(wr, n),
                  racketLocalPoint: local(wr, sub(point, pos(probe, racket))),
                  shuttleLocalPoint: local(ws, sub(point, pos(probe, shuttle))),
                  incomingRelativeNormalMps: -dot(rel, n),
                  incomingShuttleSpeedMps: norm(Array.from(probe.qvel.slice(55, 58))),
                }
              }
              if (!hit) {
                hit = true
                active = speed > 0.25 && 0.1 < t && t < 1
                hitPos = ball.slice()
                hitTime = d.time
                hitSpeed = speed
                firstPair = [names[a], names[b]]
              }
            }
            if (has(floor) && landing === null) landing = ball.slice(0, 2)
          }
          ct.delete()
        }
      } finally {
        contacts.delete()
      }
      if (impactTouch && !priorImpact) episodes++
      if (priorImpact && !impactTouch && impact !== null && ratio === null) {
        probe.qpos.set(d.qpos)
        probe.qvel.set(d.qvel)
        probe.ctrl.set(d.ctrl)
        engine.mj_forward(m, probe)
        const wr = frame(probe, racket),
          ws = frame(probe, shuttle),
          n = mul(wr, impact.normalLocal),
          pr = add(pos(probe, racket), mul(wr, impact.racketLocalPoint)),
          ps = add(pos(probe, shuttle), mul(ws, impact.shuttleLocalPoint)),
          outRel = sub(pointVelocity(probe, shuttle, ps), pointVelocity(probe, racket, pr)),
          out = dot(outRel, n),
          inc = impact.incomingRelativeNormalMps
        ratio = inc > 0 ? out / inc : null
        impact.outgoingRelativeNormalMps = out
        impact.normalCOR = ratio
        passiveImpact =
          ratio !== null && ratio >= 0 && ratio <= 1.000001 && impact.incomingShuttleSpeedMps <= 11.3
      }
      priorImpact = impactTouch
      const [rel, R] = pose(),
        dr = norm(sub(rel, rel0)),
        ag = angle(R0, R)
      drift = Math.max(drift, dr)
      gripAngle = Math.max(gripAngle, ag)
      if (
        groups.size >= 2 &&
        (groups.has('thumb') || groups.has('palm')) &&
        !floorContact &&
        !nonhand &&
        dr < 0.04 &&
        ag < 0.4
      ) {
        gripCont++
        gripLong = Math.max(gripLong, gripCont)
      } else gripCont = 0
      if (!hit && incoming === null && prev[1] > netY && ball[1] <= netY) {
        const f = (netY - prev[1]) / (ball[1] - prev[1])
        incoming = prev[2] + f * (ball[2] - prev[2]) - netTop - clearRadius
      }
      if (hit && landing === null && outgoing === null && prev[1] < netY && ball[1] >= netY) {
        const f = (netY - prev[1]) / (ball[1] - prev[1])
        outgoing = prev[2] + f * (ball[2] - prev[2]) - netTop - clearRadius
      }
      prev = ball
      const q = d.qpos
      tilt = Math.max(tilt, 2 * Math.asin(Math.min(1, Math.hypot(q[4], q[5]))))
      const forces = d.actuator_force
      for (let i = 0; i < limits.length; i++) force = Math.max(force, Math.abs(forces[i]) / limits[i])
      if (tick % 100 === 0) trace.push({ t: d.time, shuttle: ball, racket: r })
      if (q[2] < 0.45 || !q.every(Number.isFinite)) {
        valid = false
        break
      }
      if (tick + 1 === Math.round(Math.round((tick + 1) * dt * frameHz) / (dt * frameHz)))
        yield {
          hit,
          active,
          incoming,
          outgoing,
          impactPassivity: passiveImpact,
          impactRatio: ratio,
          episodes,
          retained: false,
          recovered: false,
          legal: false,
          netHit: inNet || outNet,
          contactPair: firstPair,
          force,
          landing,
        }
    }
    const warnings = d.warning
    for (let i = 0; i < warnings.size(); i++) if ((warnings.get(i)?.number ?? 0) > 0) valid = false
    const recovered =
        valid &&
        d.qpos[2] > 0.72 &&
        norm(Array.from(d.qvel.slice(0, 3))) < 0.2 &&
        tilt < 0.25 &&
        force <= 1.000001,
      retained =
        !floorContact &&
        !nonhand &&
        gripLong * dt >= 1.5 &&
        gripCont * dt >= 0.5 &&
        drift < 0.045 &&
        gripAngle < 0.4,
      corkFace = firstPair?.includes('shuttle_cork') && firstPair?.includes('racket_face'),
      legal = !!(
        passiveImpact &&
        episodes === 1 &&
        corkFace &&
        active &&
        retained &&
        recovered &&
        hitPos &&
        hitPos[1] < netY - 0.015 &&
        incoming > 0 &&
        !inNet &&
        !otherBefore &&
        !otherAfter &&
        !robotNet &&
        !racketNet &&
        !outNet &&
        outgoing > 0 &&
        landing &&
        landing[1] >= netY + 0.02 &&
        landing[1] <= netY + 6.625 &&
        Math.abs(landing[0] - courtX) <= 2.515
      )
    return {
      legalReturn: legal,
      activePhysicalRacketContact: active,
      firstContactPair: firstPair,
      contactTime: hitTime,
      contactPosition: hitPos,
      racketSpeedAtContact: hitSpeed,
      actualImpactPassivity: passiveImpact,
      impactEpisodes: episodes,
      impactRelativeNormal: impact,
      incomingClearanceM: incoming,
      clearanceM: outgoing,
      landing,
      retainedGrip: retained,
      recovered,
      robotNetContact: robotNet,
      racketNetContact: racketNet,
      incomingNetHit: inNet,
      outgoingNetHit: outNet,
      otherShuttleContactBeforeStrike: otherBefore,
      otherShuttleContactAfterStrike: otherAfter,
      longestGripSeconds: gripLong * dt,
      maxGripDriftM: drift,
      maxGripAngleRad: gripAngle,
      peakRootTiltRad: tilt,
      peakActuatorForceFraction: force,
      trace,
    }
  }
  function renderMeta() {
    const bodies = Array.from({ length: m.nbody }, (_, id) => ({
      id,
      name: engine.mj_id2name(m, 1, id) || '',
    }))
    const ids = names.flatMap((name, id) =>
      /^(net|net_post_|racket_|shuttle_)/.test(name) || name === 'floor' ? [id] : [],
    )
    const geoms = ids.map((id) => {
      const g = {
        id,
        body: m.geom_bodyid[id],
        name: names[id],
        type: m.geom_type[id],
        size: Array.from(m.geom_size.slice(id * 3, id * 3 + 3)),
        rgba: Array.from(m.geom_rgba.slice(id * 4, id * 4 + 4)),
      }
      if (g.type === 7) {
        const i = m.geom_dataid[id],
          av = m.mesh_vertadr[i] * 3,
          af = m.mesh_faceadr[i] * 3
        assert.ok(i >= 0, 'Actual equipment mesh missing')
        g.vertices = Array.from(m.mesh_vert.slice(av, av + m.mesh_vertnum[i] * 3))
        g.faces = Array.from(m.mesh_face.slice(af, af + m.mesh_facenum[i] * 3))
      }
      return g
    })
    const fingerBodies = bodies.filter((x) => /^(left|right)_hand_/.test(x.name)).length
    assert.equal(fingerBodies, 14)
    return { bodies, geoms, fingerBodies, physicsHz: 2000 }
  }
  function close() {
    jacp.delete()
    jacr.delete()
    probe.delete()
    d.delete()
    m.delete()
  }
  return { reset, prepare, run, renderMeta, close, d }
}
