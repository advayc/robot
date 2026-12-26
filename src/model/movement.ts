import jointSpecs from './joints.json'
import { clamp, ease, type World, type Robot } from '../sim/physics'
import { hold, interpolate, type Frames } from '../sim/motion'

export type Snapshot = { targets: number[]; seconds: number }
export type Demonstration = { joints: string[]; neutral: number[]; poses: Snapshot[] }
export type Movement = { seconds: number; channels: number; trajectory: Float32Array }

const samples = 129,
  centers = 48
export const maxPoses = 10
const configurations: Record<string, { joints: string[]; neutral: number[]; limits: number[][] }> =
  jointSpecs

export function validateDemo(d: Demonstration, robot: Robot) {
  const spec = d && Array.isArray(d.joints) && configurations[robot + String(d.joints.length)]
  if (!spec || spec.joints.some((name, i) => d.joints[i] !== name))
    throw new Error('Check the robot and joint order in the movement.')
  const vector = (a: number[]) =>
    Array.isArray(a) &&
    a.length === spec.joints.length &&
    a.every(
      (n, i) => Number.isFinite(n) && n >= spec.limits[i][0] - 1e-6 && n <= spec.limits[i][1] + 1e-6,
    )
  if (!vector(d.neutral) || d.neutral.some((v, i) => Math.abs(v - spec.neutral[i]) > 1e-6))
    throw new Error('Check the neutral pose for this robot.')
  if (
    !Array.isArray(d.poses) ||
    !d.poses.length ||
    d.poses.length > maxPoses ||
    d.poses.some(
      (p) =>
        !p || !vector(p.targets) || !Number.isFinite(p.seconds) || p.seconds < 0.35 || p.seconds > 2.5,
    )
  )
    throw new Error('Use 1 to 10 poses within the joint limits, lasting 0.35 to 2.5 seconds each.')
  if (!d.poses.some((p) => p.targets.some((q, j) => Math.abs(q - d.neutral[j]) > 0.0004)))
    throw new Error('Move a joint before saving a pose.')
  return {
    joints: d.joints.slice(),
    neutral: d.neutral.slice(),
    poses: d.poses.map((p) => ({ targets: p.targets.slice(), seconds: p.seconds })),
  }
}

/** Solve a regularized positive definite system for several outputs at once.
 * Each row contains one row of A followed by the targets B, overwritten by X. */
export function solve(rows: Float64Array[]) {
  for (let i = 0; i < rows.length; i++) {
    const pivot = rows[i][i]
    if (!(pivot > 1e-10)) throw new Error('The examples could not be fitted. Check for duplicates.')
    for (let j = i; j < rows[i].length; j++) rows[i][j] /= pivot
    for (let k = 0; k < rows.length; k++) {
      if (k === i) continue
      const factor = rows[k][i]
      for (let j = i; j < rows[k].length; j++) rows[k][j] -= factor * rows[i][j]
    }
  }
}

function basis(phase: number) {
  const x = Float64Array.from({ length: centers }, (_, i) =>
    Math.exp(-0.5 * ((phase * (centers - 1) - i) / 0.88) ** 2),
  )
  const total = x.reduce((a, b) => a + b, 0)
  return x.map((v) => v / total)
}

/** Fit a joint-space movement primitive to a small demonstration via ridge
 * regression. Shared normalized radial basis functions keep all joints in phase.
 * The Python adaptation uses the same fit and stores it in the ONNX graph. */
export function fitMovement(d: Demonstration): Movement {
  const channels = d.neutral.length
  const poses = [...d.poses, { targets: d.neutral, seconds: 0.85 }]
  const seconds = poses.reduce((v, p) => v + p.seconds, 0)
  const gram = Array.from({ length: centers }, (_, i) => {
    const row = new Float64Array(centers + channels)
    row[i] = 0.0005
    return row
  })
  for (let k = 0; k < 257; k++) {
    const f = k / 256
    let time = f * seconds,
      from = d.neutral,
      i = 0
    while (i < poses.length - 1 && time > poses[i].seconds) {
      time -= poses[i].seconds
      from = poses[i++].targets
    }
    const x = basis(f),
      t = ease(clamp(time / (poses[i].seconds * 0.82), 0, 1))
    const target = poses[i].targets.map((v, j) => from[j] + (v - from[j]) * t - d.neutral[j])
    for (let r = 0; r < centers; r++) {
      if (x[r] < 1e-12) continue
      for (let c = 0; c < centers; c++) gram[r][c] += x[r] * x[c]
      for (let c = 0; c < channels; c++) gram[r][centers + c] += x[r] * target[c]
    }
  }
  solve(gram)
  const trajectory = new Float32Array(samples * channels)
  for (let k = 0; k < samples; k++) {
    const x = basis(k / (samples - 1))
    for (let j = 0; j < channels; j++) {
      const y = x.reduce((v, z, i) => v + z * gram[i][centers + j], d.neutral[j])
      const values = poses.map((p) => p.targets[j])
      trajectory[k * channels + j] = clamp(y, Math.min(...values), Math.max(...values))
    }
  }
  return { trajectory, seconds, channels }
}

export function jointRange(w: World, i: number) {
  const m = w.m
  const index = 2 * m.actuator_trnid[2 * i]
  const low = m.jnt_range[index],
    high = m.jnt_range[index + 1]
  return { low, high }
}

export function* perform(w: World, move: Movement): Frames {
  const { trajectory, seconds, channels } = move
  if (channels !== w.m.nu)
    throw new Error('This movement needs the ' + channels + '-actuator configuration.')
  if (
    !Number.isFinite(seconds) ||
    seconds < 1 ||
    seconds > 26 ||
    trajectory.length !== channels * samples
  )
    throw new Error('Invalid movement duration or size.')
  const bounds = Array.from({ length: channels }, (_, i) => jointRange(w, i))
  for (let k = 0; k < trajectory.length; k++) {
    const { low, high } = bounds[k % channels]
    const value = trajectory[k]
    if (!Number.isFinite(value) || value < low - 1e-5 || value > high + 1e-5)
      throw new Error('A pose exceeds the limits of this robot.')
  }
  if (w.ctrl.some((v, j) => Math.abs(v - w.neutral[j]) > 0.001))
    yield* interpolate(w, w.neutral, 0.65, 'Prepare')
  const ticks = Math.ceil(seconds / w.dt)
  for (let i = 1; i <= ticks; i++) {
    const frame = (i / ticks) * (samples - 1)
    const a = Math.floor(frame),
      b = Math.ceil(frame)
    for (let j = 0; j < channels; j++) {
      const lo = trajectory[a * channels + j]
      w.ctrl[j] = lo + (frame - a) * (trajectory[b * channels + j] - lo)
    }
    yield 'Learned movement'
  }
  yield* interpolate(w, w.neutral, 0.12, 'Rest')
  yield* hold(w, 0.16, 'Balance')
}
