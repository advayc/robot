export const dt = 1 / 120
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
export const smooth = (v: number) => {
  v = clamp(v, 0, 1)
  return v * v * (3 - 2 * v)
}
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
