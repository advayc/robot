const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
export const BLOCK_PREP = 0.3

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

// Show the same narrow racket guard for either side until the shuttle
// leaves the opponent's strings. The actual flight decides the block.
const ready = [
  0.09, -0.04, 0.17, -0.41, 0.41, 0.07, 0.15, 0.1, 0.03, 0.03, -0.91, -0.28, 0.13, 0.22, -0.16, 0.42,
  -0.12,
]
export function prepareBlock(motion, strikeTime) {
  const keys = motion.keys
  const [rest, guard, zero] = keys.pop()
  const anticipate = Math.max(rest, strikeTime - motion.hit - 0.095)
  keys.push([anticipate, ready, zero], [anticipate + 0.24, ready, zero], [anticipate + 0.62, guard, zero])
}

// A fast, descending smash can pass through the player's reach in just a
// few centimetres of height. Prefer the least hurried plant near waist level.
export function blockIntercept(intercept, side, current, now) {
  let best
  let cost = Infinity
  for (const height of [1, 1.065, 0.935, 1.125, 0.88, 0.83, 0.78, 0.73]) {
    const sample = intercept(height)
    if (!sample) continue
    const { p, t } = sample
    const x = 0.5 + side * (p[0] - 0.5)
    const y = 1 + side * (p[1] - 1)
    if (y > 0.8) continue
    const travel = t - now
    const { reach } = defense([x, y], current)
    if (travel < BLOCK_PREP) continue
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
  keys[0] = [-travel, ready, keys[0][2]]
  keys[1][0] = backhand ? -0.082 : -0.115
  keys[3][0] = 0.12
  keys[4][0] = 0.54
  const fraction = backhand ? 0.51 : 0.65
  for (const k of [1, 3]) keys[k][1] = q.map((x, j) => x + fraction * (keys[k][1][j] - x))
}
