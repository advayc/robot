import type { Point, Side } from '../match/contract'

export const court = { length: 14, width: 8, netHeight: 2.24 }
export const radius = 0.105
export const dt = 1 / 120
export const gravity = 9.81
const drag = 0.16
const terminal = gravity / drag
export const point = (x = 0, y = 0, z = 0): Point => ({ x, y, z })
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const other = (team: Side): Side => (team === 0 ? 1 : 0)
export const facing = (team: Side) => (team === 0 ? 1 : -1)

// Closed form of dv/dt = -drag * v - g * up. The shot solver and the live
// integrator use the same dynamics. No guiding forces act in flight.
const travel = (t: number) => -Math.expm1(-drag * t) / drag
const tickTravel = travel(dt)
const tickDecay = Math.exp(-drag * dt)

export function launch(from: Point, to: Point, time: number) {
  const s = travel(time)
  return point((to.x - from.x) / s, (to.y - from.y) / s, (to.z - from.z + terminal * time) / s - terminal)
}

export function predict(from: Point, v: Point, t: number) {
  const s = travel(t)
  return point(from.x + v.x * s, from.y + v.y * s, from.z + (v.z + terminal) * s - terminal * t)
}

export function advance(p: Point, v: Point) {
  p.x += v.x * tickTravel
  p.y += v.y * tickTravel
  p.z += (v.z + terminal) * tickTravel - terminal * dt
  v.x *= tickDecay
  v.y *= tickDecay
  v.z = (v.z + terminal) * tickDecay - terminal
}

export function descent(p: Point, v: Point, height: number) {
  let lo = Math.max(0, Math.log1p(v.z / terminal) / drag)
  let hi = lo + 2
  for (let i = 0; i < 16; ++i) {
    const t = (lo + hi) / 2
    if (p.z + (v.z + terminal) * travel(t) - terminal * t > height) lo = t
    else hi = t
  }
  return hi
}

export function timeAtX(p: Point, v: Point, x: number) {
  return -Math.log1p((-drag * (x - p.x)) / v.x) / drag
}

// Sweep the centre segment against the sheet and its rounded top tape.
// Returning a fault on the attacker's side kills the attack, then the ball
// rebounds into that same court. A legal crossing must be inside the antennas.
export function netFault(before: Point, after: Point): 'Net' | 'Antenna' | null {
  if (Math.min(Math.abs(before.x), Math.abs(after.x)) > radius && before.x * after.x > 0) return null
  const dx = after.x - before.x
  const dz = after.z - before.z
  const t = clamp(-(before.x * dx + (before.z - court.netHeight) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  const x = before.x + dx * t
  const z = Math.max(0, before.z + dz * t - court.netHeight)
  const crosses = before.x * after.x <= 0 && dx !== 0
  if (crosses && Math.abs(before.y - (before.x * (after.y - before.y)) / dx) + radius > court.width / 2)
    return 'Antenna'
  if (x * x + z * z <= radius * radius || (crosses && before.z - (before.x * dz) / dx <= court.netHeight))
    return 'Net'
  return null
}

export function landing(p: Point, last: Side) {
  // A line touch counts in. Interpolate x/y at the floor before calling.
  const out = Math.abs(p.x) > court.length / 2 || Math.abs(p.y) > court.width / 2
  const winner: Side = out ? other(last) : p.x < 0 ? 1 : 0
  return { winner, out }
}

export function won(score: [number, number], side: Side) {
  return score[side] >= 15 && score[side] - score[other(side)] >= 2
}
