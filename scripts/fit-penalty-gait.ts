import { Quaternion, Vector3 as V } from 'three'
import { randomSource } from '../src/arena/penalties/controller'
import { pitch, yaw } from '../src/arena/match/ik'
import { kickerPose, type Swing, type Gait } from '../src/arena/penalties/motion'
import { dt } from '../src/arena/penalties/physics'

const scale = 1.48
const thigh = 0.306 * scale,
  shin = 0.31757 * scale
export function leg(p: ReturnType<typeof kickerPose>, side: 'left' | 'right') {
  const sign = side === 'left' ? 1 : -1
  const base = yaw(p.yaw).multiply(new Quaternion().setFromAxisAngle(new V(1, 0, 0), p.roll))
  const shoe = yaw(p[side === 'left' ? 'leftFootYaw' : 'rightFootYaw']).multiply(
    pitch(p[side === 'left' ? 'leftFootPitch' : 'rightFootPitch']),
  )
  const hip = new V(0, sign * 0.11645, -0.13317).multiplyScalar(scale).applyQuaternion(base).add(p.pelvis)
  const ankle = new V(-0.031, 0, 0.0355)
    .multiplyScalar(scale)
    .applyQuaternion(shoe)
    .add(p[side === 'left' ? 'leftFoot' : 'rightFoot'])
  const reach = hip.distanceTo(ankle)
  const angle =
    (Math.acos(Math.max(-1, (thigh ** 2 + shin ** 2 - reach ** 2) / (2 * thigh * shin))) * 180) / Math.PI
  return { reach, angle }
}

// Scurr & Hall (2009), Tables 2–3: two included angles at contact and
// kicking-knee excursion. Also constrain the rigid G1 geometry throughout.
export function assessGait(swing: Swing, gait: Gait) {
  let strike = 0,
    support = 0,
    folded = 180,
    follow = 0,
    plant = 0,
    peakReach = 0
  let armError = 0,
    armSamples = 0,
    peakHandSpeed = 0
  let prev: ReturnType<typeof kickerPose> | undefined
  const forward = new V(Math.cos(swing.yaw - 0.44), Math.sin(swing.yaw - 0.44), 0)
  for (let i = -182; i <= 105; ++i) {
    const pose = kickerPose(0, i * dt, swing, gait)
    const l = leg(pose, 'left'),
      r = leg(pose, 'right')
    peakReach = Math.max(peakReach, l.reach, r.reach)
    if (i === -15) plant = l.angle
    if (i >= -15 && i <= 0) folded = Math.min(folded, r.angle)
    if (i === 0) {
      strike = r.angle
      support = l.angle
    }
    if (i === 9) follow = r.angle
    if (prev)
      peakHandSpeed = Math.max(
        peakHandSpeed,
        prev.leftHand.distanceTo(pose.leftHand) / dt,
        prev.rightHand.distanceTo(pose.rightHand) / dt,
      )
    if (i >= -140 && i < -55) {
      const hands = pose.leftHand.dot(forward) - pose.rightHand.dot(forward)
      const feet = pose.rightFoot.dot(forward) - pose.leftFoot.dot(forward)
      armError += (hands - 0.71 * feet) ** 2
      armSamples++
    }
    prev = pose
  }
  const armRmseM = Math.sqrt(armError / armSamples)
  // The plant should flex into the strike and the leg should continue
  // through the ball before folding to land. Penalize overreach heavily.
  const loss =
    ((strike - 156.2) / 10.1) ** 2 +
    ((support - 135.3) / 7.8) ** 2 +
    ((strike - folded - 68.1) / 18.6) ** 2 +
    ((plant - 151) / 10) ** 2 +
    ((follow - 138) / 12) ** 2 +
    (armRmseM / 0.09) ** 2 +
    Math.max(0, peakHandSpeed - 8) ** 2 +
    (Math.max(0, peakReach - 0.917) * 1000) ** 2
  return { loss, strike, support, folded, plant, follow, peakReach, peakHandSpeed, armRmseM }
}

export function fitGait(sessions: number) {
  const seed = 12119
  const rng = randomSource(seed)
  const initial: Gait = {
    plantHeight: 1.04,
    strikeHeight: 1.11,
    strikeRoll: 0.135,
    load: 0.4,
    extension: 0.75,
    shoulder: 0.4,
  }
  const bounds: Record<keyof Gait, [number, number]> = {
    plantHeight: [1.02, 1.09],
    strikeHeight: [1.1, 1.17],
    strikeRoll: [0.12, 0.29],
    load: [0.39, 0.525],
    extension: [0.74, 0.94],
    shoulder: [0.32, 0.77],
  }
  const swings = [
    { speed: 15, lift: 0.065, yaw: -0.25 },
    { speed: 17, lift: 0.155, yaw: 0.1 },
    { speed: 19, lift: 0.256, yaw: 0.25 },
    { speed: 21.7, lift: 0.39, yaw: 0 },
  ]
  const score = (g: Gait) => swings.reduce((sum, s) => sum + assessGait(s, g).loss, 0) / swings.length
  const candidates = 16
  const initialLoss = score(initial)
  let checkpoint = initial,
    loss = initialLoss
  const rounds = []
  for (let session = 1; session <= sessions; session++) {
    const centre = checkpoint
    const spread = 0.55 * 0.84 ** (session - 1)
    for (let i = 0; i < candidates; i++) {
      const gait = { ...centre }
      for (const key of Object.keys(bounds) as (keyof Gait)[]) {
        const [min, max] = bounds[key]
        gait[key] = Math.max(min, Math.min(max, centre[key] + (rng() * 2 - 1) * spread * (max - min)))
      }
      const candidate = score(gait)
      if (candidate < loss) {
        loss = candidate
        checkpoint = gait
      }
    }
    rounds.push({ session, loss })
  }
  const probe = { speed: 17, lift: 0.2, yaw: 0 }
  return {
    checkpoint,
    report: {
      method: 'Seeded search over six gait parameters, lower loss wins',
      seed,
      candidates,
      swings,
      initialLoss,
      loss,
      rounds,
      probe,
      before: assessGait(probe, initial),
      after: assessGait(probe, checkpoint),
    },
  }
}
