import { ease } from '../../sim/physics'
import policy from './set-shot.json'

export const cradle = policy.cradle
const ramp = (t: number) => ease(Math.max(0, Math.min(1, t)))

// Both shots start at the same physically settled chest hold. The numbers in
// set-shot.json are fitted joint excursions (rad) and timing (s), never ball paths.
export function setShot(
  ctrl: Float64Array,
  style: 'set' | 'arc',
  t: number,
  drift: number,
  speed: number,
) {
  const shot = policy[style]
  const dip = ramp((t - 0.06) / (0.54 - shot.lead))
  const drive = ramp((t - 0.6 + shot.lead) / (0.86 * shot.duration))
  const load = dip - drive
  const knee = shot.bend * load - shot.extension * (drive - ramp((t - 1.04) / 0.68))
  const balance = ramp((t - 1.08) / 0.28) * Math.max(-0.055, Math.min(0.055, 0.78 * drift + 0.24 * speed))
  ctrl.set(cradle.ctrl)
  for (const leg of [0, 6]) {
    ctrl[leg] -= 0.5 * knee + shot.hipBias * load
    ctrl[leg + 3] += knee
    ctrl[leg + 4] += -0.5 * knee + shot.hipBias * load + balance
  }
  ctrl[14] += shot.lean * load

  const lift = ramp((t - 0.6) / shot.duration)
  const extend = ramp((t - 0.6 - shot.elbowLag) / shot.duration)
  const spread = ramp((t - 0.6 - shot.delay * shot.duration) / 0.22)
  const follow = ramp((t - 0.98) / 0.34)
  for (const arm of [15, 22]) {
    const side = arm === 22 ? 1 : -1
    ctrl[arm] -= shot.shoulder * lift
    ctrl[arm + 1] -= side * shot.open * spread
    ctrl[arm + 2] += side * (shot.yaw * extend + 0.24 * follow)
    ctrl[arm + 3] += shot.elbow * extend + 0.41 * follow
    ctrl[arm + 4] += side * (shot.roll * lift - 0.185 * follow)
    ctrl[arm + 5] += shot.pitch * extend + 0.74 * follow
    ctrl[arm + 6] += side * (shot.snap * spread + 1.04 * follow)
    // The guide hand lowers first. Let the elbow fold before the arm
    // settles, so the two arms do not descend as one rigid lever.
    const lower = t - (side === 1 ? 1.37 : 1.25)
    const relax = ramp(lower / 0.99)
    ctrl[arm + 3] -= 0.36 * (ramp(lower / 0.53) - relax)
    const rest = [-0.05, -side * 0.19, side * 0.05, 0.79, side * 0.14, 0, side * 0.02]
    for (let i = 0; i < 7; i++) ctrl[arm + i] += (rest[i] - ctrl[arm + i]) * relax
  }
}
