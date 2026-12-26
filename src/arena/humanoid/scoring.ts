export type Vec3 = readonly [number, number, number]
/** Interpolated physical downward crossing of the actual opening plane.
 * It does not give credit for flying over, touching a rim, or a ball center
 * outside full-ball clearance. */
export function crossing(before: Vec3, after: Vec3, hoop: Vec3) {
  if (!(before[2] > hoop[2] && after[2] <= hoop[2])) return null
  const t = (before[2] - hoop[2]) / (before[2] - after[2])
  return Math.hypot(
    before[0] + t * (after[0] - before[0]) - hoop[0],
    before[1] + t * (after[1] - before[1]) - hoop[1],
  )
}
export function smoothstep(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}
export function tilt(q: readonly number[]) {
  // Native controller qualifies orientation by angular distance from the
  // identity quaternion, including yaw.
  return 2 * Math.acos(Math.min(1, Math.abs(q[0])))
}
