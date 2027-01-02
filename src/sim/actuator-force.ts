// MuJoCo creates a WASM view on each property read. Pass fresh views for this tick only.
export function peakForceRatio(
  force: ArrayLike<number>,
  range: ArrayLike<number>,
  peak: number,
  stopAbove = Infinity,
) {
  for (let i = 0; i < force.length; i++) {
    const limit = Math.max(Math.abs(range[2 * i]), Math.abs(range[2 * i + 1]))
    peak = Math.max(peak, Math.abs(force[i]) / limit)
    if (peak > stopAbove) break
  }
  return peak
}

export function peakForceExcess(force: ArrayLike<number>, range: ArrayLike<number>, peak: number) {
  for (let i = 0; i < force.length; i++)
    peak = Math.max(peak, force[i] - range[2 * i + 1], range[2 * i] - force[i])
  return peak
}
