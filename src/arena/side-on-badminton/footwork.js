import policy from './gait.json' with { type: 'json' }

// Positions in a player's local court frame. Positive y is toward the net.
// Three supported translations, two six-joint legs, waist and arms.
export const PLAYER_DOF = 32
export const LOWER_DOF = 15
export const SHUTTLE_OFFSET = 2 * PLAYER_DOF
const loadTime = 0.31
const timeToApex = 0.267
export const LANDING_ADVANCE = 0.051
export const JUMP_PREP = loadTime + timeToApex

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
function blend(t) {
  t = clamp(t, 0, 1)
  return t * t * t * (10 + t * (6 * t - 15))
}

// A short push can bring the shoes down while the knees are still extending.
// At the strike, use the measured height deficit to advance the landing.
// For ballistic flight, d(duration)/d(height) = 2 / takeoff speed.
export function timeLanding(leap, hit, height) {
  const { keys, end } = leap
  const apex = (keys.length - 1) / 2
  const shortfall = keys[apex][1][2] - height
  // Ignore millimetre-scale tracking error and bound the change to 15 ms.
  const lead = clamp((2 * (shortfall - 0.002)) / (9.81 * timeToApex), 0, 0.015)
  if (!lead) return
  leap.land -= lead
  // Ease the advance in after contact and back out by the recovery step.
  for (let i = apex + 1; i < keys.length - 1; i++) {
    const t = keys[i][0]
    keys[i][0] -= lead * blend((t - hit) / timeToApex) * blend((end - t) / loadTime)
  }
  for (let i = apex + 1; i < keys.length - 1; i++) {
    const before = keys[i - 1]
    const after = keys[i + 1]
    keys[i][2] = after[1].map((x, j) => (x - before[1][j]) / (after[0] - before[0]))
  }
}

// [pelvis drop, right-foot advance] in metres, relative to the ready stance.
export const READY = [0, 0]
// Widen the base and stay low as the opponent strikes. The trained gait
// receives the same two stance features. Foot placement sets the span.
export const SPLIT = [-0.034, 0.022, 0.195]
export function plant(forward, backhand, overhead) {
  const approach = clamp(forward / 0.72, -1, 1)
  if (overhead) return [0.007, -0.042]
  return [-0.019 - 0.025 * Math.max(0, approach), backhand ? -0.056 : 0.062 + 0.043 * approach]
}
export function features(dx, dy, seconds, start = READY, finish = READY) {
  const distance = Math.hypot(dx, dy)
  return [
    dx,
    dy,
    distance,
    seconds,
    distance / seconds,
    (0.955 * dx - 0.296 * dy) / Math.max(0.01, distance),
    start[0],
    start[1],
    finish[0],
    finish[1],
  ]
}

/** @param {number[]} x */
export function gait(x) {
  let h = x.map((v, i) => (v - policy.center[i]) / policy.scale[i])
  for (const { weights, bias } of policy.layers)
    h = weights.map((row, i) => Math.tanh(row.reduce((sum, w, j) => sum + w * h[j], bias[i])))
  return h
}

// Lift before translating and finish travelling before the sole touches
// down. Flatten peak swing speed while retaining zero endpoint velocity
// and acceleration.
function swingProgress(phase) {
  const t = clamp((phase - 0.04) / 0.92, 0, 1)
  return blend(t) + 11 * (t * (1 - t)) ** 3 * (1 - 2 * t)
}

// A long retreat towards the backhand sideline leaves the front foot
// extended across the body. Pull it in before the next lateral step.
export function acrossBody(dx, dy) {
  return -dx > Math.max(0.42, -1.15 * dy)
}

// A support foot is a stationary court location, independent of torso speed.
// Set down the lead foot before transferring load to let the trailing foot pass.
function schedule(from, to, seconds, action, start, finish) {
  const x = features(to[0] - from[0], to[1] - from[1], seconds, start, finish)
  const [dx, dy, length, , , lateral] = x
  const [stride, width, clearance, flex, transfer] = action ?? gait(x)
  // Faster chassés use a longer, lower swing and less vertical bounce.
  const chase = blend((length / seconds - 0.82) / 0.61)
  const n =
    length < 0.001 && start[0] === finish[0] && start[1] === finish[1]
      ? 0
      : 1 +
        Math.max(
          1,
          Math.round(length / (0.283 - 0.062 * Math.abs(lateral) + 0.05 * stride + 0.025 * chase)),
          Math.ceil((length * Math.abs(lateral)) / (0.27 + 0.015 * chase)),
        )
  const intensity = Math.min(1, Math.max(length / 0.26, start[2] || finish[2] ? 0.44 : 0))
  const lift = (0.057 + 0.021 * clearance - 0.023 * chase) * intensity
  // A straight forecourt lunge finishes on the racket foot. Pull that
  // leg back first on recovery. Sideways chassés still lead into travel.
  const straight = Math.abs(lateral) < 0.52
  const lunge = straight && dy > 0.16 && finish[0] < 0 && finish[1] > 0.04
  const retreat = (straight || acrossBody(dx, dy)) && dy < -0.12 && start[0] < 0 && start[1] > 0.04
  const lead = lunge ? n % 2 : retreat || lateral >= 0 ? 1 : 0
  const feet = [[], []]
  const plants = []
  function anchor(foot, p) {
    const sign = foot === 0 ? -1 : 1
    const spread =
      p === 0 || p === 1
        ? ((p === 0 ? start : finish)[2] ?? 0.157)
        : Math.max(0.123 + 0.026 * width, (0.095 + (length * Math.abs(lateral)) / (n - 1)) * 0.5)
    const advance = p === 0 ? start[1] : p === 1 ? finish[1] : 0
    // Keep the trailing ankle within its pitch range on long fore-aft
    // transfers. The right ankle starts farther back in the split stance.
    const toe =
      p === 0 || p === 1
        ? 0
        : (((0.071 + (dy < 0 ? 0.046 : 0.008) * chase) * Math.abs(0.4 * dx + 0.917 * dy)) /
            Math.max(0.01, length)) *
          (foot === 1 ? 1 : 0.26)
    // Match the extended plant at both ends of consecutive paths.
    const stance = p === 0 ? start : finish
    const reach =
      foot === 1 && stance[0] < 0 && advance > 0.04 ? 0.06 * clamp((advance - 0.035) / 0.065, 0, 1) : 0
    return [
      from[0] + dx * p + sign * spread,
      from[1] + dy * p + 0.012 + sign * (advance - 0.039) + toe + reach,
    ]
  }
  // Invert the pelvis path to space foot plants by distance. Short steps
  // use smoothstep. A chase accelerates for 24% of the time, cruises,
  // then brakes over the matching final 24%.
  const ramp = 0.24
  function time(p) {
    if (chase === 0) return 0.5 - Math.sin(Math.asin(1 - 2 * clamp(p, 0, 1)) / 3)
    if (p > 0.5) return 1 - time(1 - p)
    const d = Math.max(0, p) * (1 - ramp)
    return d < ramp / 2 ? Math.sqrt(2 * ramp * d) : d + ramp / 2
  }
  for (let i = 0; i < n; i++) {
    const foot = (lead + i) % 2
    const begin = time((i - 0.5) / (n - 1)),
      end = time((i + 0.5) / (n - 1))
    const margin = (end - begin) * (0.062 + 0.046 * transfer)
    const a = begin + margin,
      b = end - margin
    const dest = anchor(foot, Math.min(1, (i + 1) / (n - 1)))
    // The first step out of an overhead plant starts with a high pelvis
    // and a trailing racket foot. Put it under the moving knee before
    // lengthening the stride. Reaching too far straightens the knee midair
    // and can drive the toe into the court as the ankle unwinds.
    if (i === 0 && n > 2 && foot === 1 && start[0] > 0) {
      dest[1] -= 0.047 * blend((dy / (n - 1) - 0.18) / 0.105)
    }
    feet[foot].push({ a, b, dest })
    plants.push({ start: begin, end, foot })
  }
  // Lower into the last braking step when a lunge leaves time for it.
  // Short or fast approaches leave less room for the knee to reverse.
  const brake = lunge
    ? 0.029 *
      blend((dy - 0.12) / 0.51) *
      blend((seconds - 0.3) / 0.42) *
      blend((1.19 - length / seconds) / 0.1)
    : 0
  return (s) => {
    const t0 = Math.min(s, 1 - s)
    const d = (t0 < ramp ? (t0 * t0) / (2 * ramp) : t0 - ramp / 2) / (1 - ramp)
    const p = chase === 0 ? s * s * (3 - 2 * s) : s > 0.5 ? 1 - d : d
    const envelope = 4 * p * (1 - p) * intensity
    let load = 0.5
    const soles = feet.map((swings, foot) => {
      let pos = anchor(foot, 0)
      for (const { a, b, dest } of swings) {
        if (s < a) break
        if (s > b) {
          pos = dest
          continue
        }
        const f = (s - a) / (b - a)
        const travel = swingProgress(f)
        const height = lift * Math.sin(Math.PI * f) ** 2
        // Roll from toe down to toe up in flight, reversing on long
        // backward steps. Keep the shoe flat through the support transfer.
        const direction = clamp((dest[1] - pos[1] + 0.1) / 0.08, -1, 1)
        const free = blend((Math.min(f, 1 - f) - 0.095) / 0.11)
        return [
          pos[0] + (dest[0] - pos[0]) * travel,
          pos[1] + (dest[1] - pos[1]) * travel,
          height,
          (2.8 - 1.2 * chase) * height * Math.sin(2 * Math.PI * f) * direction * free,
        ]
      }
      return [pos[0], pos[1], 0]
    })
    let rise = 0,
      shift = 0
    for (const { start, end, foot } of plants) {
      if (s < start || s > end) continue
      const t = (s - start) / (end - start)
      const w = blend(t / 0.12) * blend((1 - t) / 0.12)
      load += w * (foot - 0.5)
      // Move the pelvis toward the loaded shoe. Scale the excursion
      // with step duration squared to bound acceleration on quick blocks.
      const sway = Math.min(0.035, 0.27 * ((end - start) * seconds) ** 2)
      const edge = blend((s * seconds) / 0.16) * blend(((1 - s) * seconds) / 0.16)
      shift = (1 - 2 * foot) * sway * edge * intensity * Math.sin(Math.PI * t)
      rise = (0.01 - 0.006 * chase) * Math.sin(Math.PI * t) ** 2
    }
    // Preserve the pose and first two derivatives at both ends.
    const phase = clamp((1 - s) / 0.54, 0, 1)
    const absorb = brake * 64 * (phase * (1 - phase)) ** 3
    return {
      root: [
        from[0] + dx * p + shift,
        from[1] + dy * p,
        start[0] +
          p * (finish[0] - start[0]) +
          envelope * (rise - 0.04 - 0.018 * flex + 0.002 * chase) -
          absorb,
      ],
      soles,
      load,
    }
  }
}

export function footwork(engine, m, probe, solve) {
  const jp = new engine.DoubleBuffer(3 * m.nv)
  const jr = new engine.DoubleBuffer(3 * m.nv)
  const ankles = ['left', 'right'].map((name) => engine.mj_name2id(m, 1, name + '_ankle_roll_link0'))
  const pads = [0, 1].flatMap((i) =>
    ['left', 'right'].map((name) => engine.mj_name2id(m, 5, name + '_foot4_collision' + i)),
  )
  const stance = [
    0, 0, 0, -0.458, 0.16, 0.06, 0.916, -0.458, -0.16, -0.458, -0.16, -0.06, 0.916, -0.458, 0.16,
  ]
  // Both robots solve in the near player frame, with toes slightly apart.
  const rotations = [1.44, 1.14].map((yaw) => [
    Math.cos(yaw),
    -Math.sin(yaw),
    0,
    Math.sin(yaw),
    Math.cos(yaw),
    0,
    0,
    0,
    1,
  ])
  // The synchronous solve consumes just the six columns of the active leg.
  // Reuse those rows across knots without holding views into Wasm memory.
  const J = Array.from({ length: 6 }, () => new Array(6).fill(0))
  function leg(q, foot, offset) {
    const b = ankles[foot],
      start = 3 + 6 * foot,
      R = rotations[foot]
    const pos = [offset[0] - 0.135, offset[1] - 0.96, 0.0348 + offset[2]]
    for (let k = 0; k < 6; k++) {
      probe.qpos.set(q)
      engine.mj_kinematics(m, probe)
      const X = probe.xpos,
        M = probe.xmat
      const err = pos.map((x, i) => x - X[3 * b + i])
      for (let a = 0; a < 3; a++) {
        const y = (a + 1) % 3,
          z = (a + 2) % 3
        let w = 0
        for (let j = 0; j < 3; j++)
          w += M[9 * b + 3 * y + j] * R[3 * z + j] - M[9 * b + 3 * z + j] * R[3 * y + j]
        err.push(0.5 * w)
      }
      if (Math.hypot(...err) < 1e-5) break
      engine.mj_comPos(m, probe)
      engine.mj_jacBody(m, probe, jp, jr, b)
      const linear = jp.GetView(),
        angular = jr.GetView()
      for (let row = 0; row < 3; row++) {
        const a = row * m.nv + start
        for (let j = 0; j < 6; j++) {
          J[row][j] = linear[a + j]
          J[row + 3][j] = angular[a + j]
        }
      }
      const dq = solve(J, err, 0.00003)
      const range = m.jnt_range
      for (let a = 0; a < 6; a++) {
        const j = start + a
        q[j] = clamp(q[j] + dq[a], range[2 * j], range[2 * j + 1])
      }
    }
  }
  const neutral = schedule([0, 0], [0, 0], 1, [0, 0, 0, 0, 0], READY, READY)(0)
  for (let i = 0; i < 2; i++) leg(stance, i, neutral.soles[i])
  probe.qpos.set(stance)
  /** @param {number[]} [action] */
  function steps(from, to, t0, t1, action, start = READY, finish = READY) {
    const duration = t1 - t0
    const sample = schedule(from, to, duration, action, start, finish)
    const count = Math.max(10, Math.ceil(duration / 0.012))
    const keys = []
    for (let i = 0; i <= count; i++) {
      const s = i / count
      const { root, soles, load } = sample(s)
      const q = stance.slice()
      q.splice(0, 3, ...root)
      for (let foot = 0; foot < 2; foot++) {
        const sole = soles[foot]
        leg(q, foot, sole)
        if (sole[3]) {
          const ankle = 7 + 6 * foot
          q[ankle] = clamp(q[ankle] + sole[3], m.jnt_range[2 * ankle], m.jnt_range[2 * ankle + 1])
        }
      }
      keys.push([t0 + s * duration, q, new Array(LOWER_DOF).fill(0), load])
    }
    return tangents(keys, duration)
  }
  function tangents(keys, duration) {
    const count = keys.length - 1
    for (let i = 1; i < count; i++) {
      keys[i][2] = keys[i + 1][1].map((x, j) => ((x - keys[i - 1][1][j]) * count) / (2 * duration))
    }
    probe.qpos.set(stance)
    return keys
  }
  // A planted countermovement and extension launch the robot. While airborne,
  // the leg targets trade places and the vertical slide is unpowered.
  function jump(at, hit, launch) {
    const release = hit - timeToApex
    // Measured extension-to-flight timing for the G1. This schedules knee
    // flexion, while MuJoCo determines the actual takeoff and touchdown.
    const span = 2 * timeToApex
    const land = release + span
    const start = release - loadTime
    const end = land + loadTime
    const keys = []
    const high = 0.014
    // The fit supplies the original leg extension speed. Increase the
    // push against the floor before the feet release.
    const extensionSpeed = launch + 0.071
    // Keep the same number of knots across launch commands. Adding or
    // dropping a knot shifts the acceleration pulse during toe-off.
    const count = 124
    for (let i = 0; i <= count; i++) {
      const t = start + ((end - start) * i) / count
      const u = Math.min(t - release, land - t)
      // Leave a little more knee and ankle travel in reserve on landing.
      const low = t > hit ? -0.114 : -0.13
      const push = (2 * (high - low)) / extensionSpeed
      const flight = clamp((t - release) / (land - release), 0, 1)
      // The heels fold back early, then the racket leg sweeps through
      // as the arm extends. Bring the feet under the hips before landing.
      const swap = blend((flight - 0.15) / 0.59)
      const arc = Math.sin(Math.PI * flight)
      const tuck = Math.sin(Math.PI * (flight + 0.215 * arc)) ** 2
      const stride = (LANDING_ADVANCE + 0.158 * arc ** 2) * swap
      const rise =
        u < -push
          ? low * blend((u + loadTime) / (loadTime - push))
          : u < 0
            ? low + (high - low) * ((u + push) / push) ** 2
            : high + 4.905 * u * (span - u)
      // Blend the airborne and planted sole targets over the last 9 cm
      // of descent. A hard max here snapped both knees into flexion
      // before the feet could take the load. Leave the floor push intact.
      const lift = rise - high
      const cushion = 0.09
      const glide =
        t > release + span / 2 && t < land + push && Math.abs(lift) < cushion
          ? (lift + cushion) ** 2 / (4 * cushion)
          : Math.max(0, lift)
      // Extend the feet as the racket comes across the body. Waiting for
      // full leg extension leaves too little knee travel to brake.
      const reach = 0.03 * Math.max(0, 1 - ((t - land) / push) ** 2) ** 3
      const q = stance.slice()
      q.splice(0, 3, ...at, rise)
      for (let foot = 0; foot < 2; foot++) {
        const sign = 2 * foot - 1
        const sole = [
          at[0] + 0.157 * sign,
          at[1] + 0.012 + sign * (-0.039 + stride) - (foot ? 0.169 : 0.073) * tuck,
          // The non-racket foot takes the first load.
          glide - reach * (1 - sign * 0.19) + (foot ? 0.155 : 0.107) * tuck,
        ]
        leg(q, foot, sole)
        q[7 + 6 * foot] += 0.31 * tuck
        // Roll onto the trailing forefoot as the knees compress.
        if (t > hit && foot === 0) q[7] += 0.18 * blend((-rise - 0.02) / 0.09)
      }
      keys.push([t, q, new Array(LOWER_DOF).fill(0), 0.5])
    }
    return { keys: tangents(keys, end - start), start, end, release, land }
  }
  // Map the desired normal loads back to joint torque using J_z transposed.
  // Actual normal force and traction come from the MuJoCo floor contacts.
  const weight = m.body_subtreemass[1] * 9.81
  function support(d, tau, player, path, leap) {
    let load = 0.5
    if (path && path.length > 1 && d.time > path[0][0] && d.time < path.at(-1)[0]) {
      const i = ((d.time - path[0][0]) / (path.at(-1)[0] - path[0][0])) * (path.length - 1)
      const k = Math.min(path.length - 2, Math.floor(i))
      load = path[k][3] + (i - k) * (path[k + 1][3] - path[k][3])
    }
    const base = PLAYER_DOF * player,
      P = d.geom_xpos,
      A = d.xanchor,
      U = d.xaxis
    let force = 0.88 * weight
    if (leap) {
      // Unload during flight and ramp knee braking over 18 ms at touchdown.
      const phase = d.time < leap.release ? 1 : blend((d.time - leap.land + 0.014) / 0.018)
      force = clamp(tau[base + 2] + d.qfrc_bias[base + 2], 0, 1120) * phase
    }
    tau[base + 2] -= force
    for (let foot = 0; foot < 2; foot++) {
      const f = force * (foot === 0 ? load : 1 - load)
      const pad = 3 * pads[2 * player + foot]
      for (let k = 0; k < 6; k++) {
        const j = base + 3 + 6 * foot + k
        tau[j] -= f * (U[3 * j] * (P[pad + 1] - A[3 * j + 1]) - U[3 * j + 1] * (P[pad] - A[3 * j]))
      }
    }
  }
  function close() {
    jp.delete()
    jr.delete()
  }
  return { jump, steps, stance, support, close }
}
