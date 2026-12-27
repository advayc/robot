// Split each of the two original Hermite curves at the edge of the contact
// window. Reusing both position and velocity reproduces the whole inner arc.
function atContact([duration, end], q, v, t) {
  const u = t / duration
  const s = u * u * (3 - 2 * u)
  const ds = (6 * u * (1 - u)) / duration
  return [
    t,
    q.map((a, j) => a + (end[j] - a) * s + v[j] * t * (1 - u) ** 2),
    v.map((r, j) => (end[j] - q[j]) * ds + r * (1 - u) * (1 - 3 * u)),
  ]
}

// Match acceleration on both sides of an intermediate key. Zeroing speed
// here would briefly stop the arm at the top of each backswing.
function carry([t0, before, v0], t, pose, [t1, after, v1]) {
  const a = t - t0
  const b = t1 - t
  return [
    t,
    pose,
    pose.map((x, j) => {
      const incoming = (3 * (x - before[j])) / a - (v0?.[j] ?? 0)
      const outgoing = (3 * (after[j] - x)) / b - (v1?.[j] ?? 0)
      return (incoming * b + outgoing * a) / (2 * (a + b))
    }),
  ]
}

function blend(base, pose, trunk, guide, racket) {
  return pose.map((x, j) => base[j] + (x - base[j]) * (j < 3 ? trunk : j < 10 ? guide : racket))
}

export function groundedStroke({ keys, q, v }, stroke) {
  if (stroke === 'block' || stroke === 'smash') return
  const [ready, load, hit, release, guard] = keys
  const overhead = stroke === 'clear' || stroke === 'drop'
  const back = stroke === 'backhand'
  const serve = stroke === 'serve'
  const net = stroke === 'net'
  const quick = serve || net
  const low = net || stroke === 'lift'
  const before = atContact(load, q, v, -0.021)
  const after = atContact(release, q, v, 0.021)

  // Waist, guide shoulder and elbow. Track a high feed with the free hand,
  // open both elbows on the backhand and lean into a low pickup.
  const prep = load[1].slice()
  prep[0] = back ? 0.16 : overhead ? -0.24 : quick ? -0.09 : -0.17
  prep[1] = back ? 0.05 : -0.06
  prep[2] = overhead ? -0.035 : low ? 0.225 : 0.11
  prep[3] = overhead ? -1.02 : serve ? -1.09 : back ? -0.68 : -0.81
  prep[4] = serve ? 0.06 : back ? 0.62 : 0.39
  prep[5] = serve ? -0.55 : -0.09
  prep[6] = serve ? 0.39 : 0.24
  // Keep the clear and drop preparation alike until the wrist turns.
  if (overhead) prep.splice(10, 7, -1.9, -0.6, -0.36, 0.72, 0.24, -0.26, -0.46)
  else if (back) prep.splice(10, 7, -0.9, -0.47, 0.38, -0.12, -0.9, -0.71, -0.31)
  else if (stroke === 'drive') prep.splice(10, 7, -1.24, -0.56, -0.65, 0.8, 0.66, -0.48, -0.2)
  else prep[11] = Math.min(-0.14, prep[11])

  const follow = release[1].slice()
  follow[0] = back ? 0.11 : net ? 0.21 : overhead ? 0.39 : 0.33
  follow[2] = low ? 0.17 : overhead ? 0.14 : 0.08
  follow[3] = -0.07
  follow[4] = back ? 0.65 : 0.42
  follow[6] = 0.3
  if (overhead) {
    follow.splice(10, 4, -2.23, -0.28, -0.07, 1.35)
    follow[15] = stroke === 'clear' ? 1.03 : 0.78
  } else {
    follow[15] = Math.min(1.22, follow[15])
    if (back) {
      follow[11] = -0.13
      follow[14] = -1.43
    }
  }
  // Fold back across the chest before squaring up for the next split step.
  const fold = guard[1].slice()
  fold[0] = overhead ? 0.31 : back ? -0.1 : 0.125
  fold[2] = overhead ? 0.21 : 0.16
  fold[3] = -0.32
  fold[4] = 0.44
  fold[6] = 0.22
  if (overhead) fold.splice(10, 7, -1.48, 0.08, 0.06, 1.15, 0.64, 0.54, -0.18)
  else if (back) fold.splice(10, 7, -1.17, -0.35, 0.22, 0.83, -0.52, 0.63, -0.19)
  else fold.splice(10, 7, -1.21, -0.49, -0.26, 0.81, 0.72, 0.45, 0.16)

  const early = ready[1].map((x, j) => load[1][j] * 0.66 + x * 0.34)
  const late = guard[1].map((x, j) => release[1][j] * 0.5 + x * 0.5)
  const wind = blend(
    early,
    prep,
    serve ? 0 : overhead ? 0.12 : 0.31,
    serve ? 0.42 : overhead ? 0.64 : 0.78,
    serve ? 0.42 : 0.78,
  )
  const extend = blend(release[1], follow, 0.27, 0.49, 0.85)
  const reset = blend(late, fold, 0.57, 0.6, 0.75)
  const loadTime = serve ? -0.17 : Math.max(ready[0] * 0.5, -0.327)
  const reachTime = quick ? 0.175 : 0.195
  const foldTime = quick ? 0.385 : 0.407
  const rest = [quick ? 0.56 : 0.67, guard[1], guard[2]]
  const reach = carry(after, reachTime, extend, [foldTime, reset])
  const recovery = carry([reachTime, extend], foldTime, reset, rest)
  // Solve the coupled tangent equations for the two recovery knots.
  const a = (reachTime - after[0]) / (2 * (foldTime - after[0]))
  const b = (rest[0] - foldTime) / (2 * (rest[0] - reachTime))
  for (let j = 0; j < q.length; j++) {
    reach[2][j] = (reach[2][j] - a * recovery[2][j]) / (1 - a * b)
    recovery[2][j] -= b * reach[2][j]
  }
  keys.splice(1, 4, carry(ready, loadTime, wind, before), before, hit, after, reach, recovery, rest)
}
