const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

// A right-handed player can cover the body with a short backhand. Fit the
// contact inside the wrist's working range before asking the feet to move.
export function defense(p, current) {
  const dx = p[0] + 0.135 - current[0]
  const dy = p[1] + 0.96 - current[1]
  const backhand = dx < 0.165
  const reach = [backhand ? clamp(dx, -0.255, -0.078) : clamp(dx, 0.41, 0.593), clamp(dy, 0.3, 0.435)]
  const target = [0.5 + 0.22 * (p[0] - 0.5), 2.7, 1.1]
  return { backhand, reach, target, flight: 0.965 }
}

// A fast, descending smash can pass through the player's reach in just a
// few centimetres of height. Prefer the least hurried plant near waist level.
export function blockIntercept(intercept, side, current, now) {
  let best
  let cost = Infinity
  for (const height of [1, 1.065, 0.935, 1.125, 0.88, 0.83]) {
    const sample = intercept(height)
    if (!sample) continue
    const { p, t } = sample
    const x = 0.5 + side * (p[0] - 0.5)
    const y = 1 + side * (p[1] - 1)
    if (y > 0.8) continue
    const travel = t - now
    const { reach, backhand } = defense([x, y], current)
    // Turning the racket over for a backhand needs extra wrist travel.
    if (travel < (backhand ? 0.395 : 0.33)) continue
    const distance = Math.hypot(x + 0.135 - reach[0] - current[0], y + 0.96 - reach[1] - current[1])
    const score = distance / (travel - 0.09) + 0.8 * Math.abs(height - 1)
    if (score < cost) {
      best = sample
      cost = score
    }
  }
  return best
}

// Shorten the backswing and follow-through but retain the impact policy's
// joint angles and velocities at contact.
export function block(motion, travel, backhand) {
  const { q, keys } = motion
  keys[0][0] = -travel
  keys[1][0] = backhand ? -0.082 : -0.115
  keys[3][0] = 0.12
  keys[4][0] = 0.54
  const fraction = backhand ? 0.51 : 0.65
  for (const k of [1, 3]) keys[k][1] = q.map((x, j) => x + fraction * (keys[k][1][j] - x))
}
