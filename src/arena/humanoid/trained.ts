import type { MjData } from '@mujoco/mujoco'
import { ease, type Engine } from '../../sim/physics'
import { HumanoidShotWorld } from './world'
import type { Vec3 } from './scoring'
import closeShot from './trained.json'
import longShot from './distance.json'

const xmlDigest = '19d001dad70997e4095a27d204b8276939749a373d5d75292be2c26195d9fbcd'
const ramp = (x: number) => ease(Math.max(0, Math.min(1, x)))

const mirror = [1, -1, -1, 1, -1, 1, -1]
const rest = [-0.21, -0.238, 0.04, 1, -0.126, 0.05, 0.03]

const { initial } = closeShot
// Each action has seven arm targets, seven timing parameters, six leg and
// torso settings, then six hand-opening parameters. The longer shot adds
// a second push and a counter-movement after the ball leaves the palms.
function shotController(policy: typeof longShot) {
  const { action, follow: release } = policy
  const distance = action.length === 36
  const [reach, straighten, twist, pitch, drop, spread, brace, hips, lean, delay, duration] = release
  const finish = [reach, spread, 0.065, straighten, twist, pitch, drop]

  const [shoulder, elbow, elbowLag, wristLag, wrist, roll, rollLag] = action.slice(7)
  const [waist, extension, ankle, legDuration, legLag, hip] = action.slice(14)
  const [widen, turn, openAt, openDuration, flick, yaw] = action.slice(20)
  const [boostAt, boostDuration, ...boost] = action.slice(26)
  const [counterAt, counterDuration, counterHip, counterAnkle, counterLean, counterYaw] =
    release.slice(11)
  const onset = [0, rollLag, rollLag, elbowLag, wristLag, wristLag, wristLag]
  const interval = [shoulder, roll, roll, elbow, wrist, wrist, wrist]

  let landing = 0
  // Learned joint targets are in radians. Only reset writes the ball's pose.
  // Close the balance loop on the measured pelvis after the drive.
  return function drive(ctrl: Float64Array, time: number, d: MjData) {
    const t = time - 0.59
    const driveTime = time - 0.52
    const extraPush = distance
      ? ramp((driveTime - boostAt) / boostDuration) * (1 - ramp((driveTime - 0.209) / 0.084))
      : 0
    const counter = distance
      ? ramp((driveTime - counterAt) / counterDuration) * (1 - ramp((driveTime - 0.44) / 0.37))
      : 0
    // Sample pelvis height just before release. A higher takeoff needs
    // more hip flexion to keep the center of mass over the feet on landing.
    if (time <= 0.72) landing = distance ? 0 : ramp((d.qpos[2] - 0.798) / 0.005)
    const cushion = landing * ramp((driveTime - 0.205) / 0.104) * (1 - ramp((driveTime - 0.44) / 0.3))
    const dip = ramp((time - 0.04) / 0.45)
    const push = ramp((t - legLag) / legDuration)
    const recover = 1 - ramp((t - 0.168) / 0.36)
    const knee = 0.635 * dip * (1 - push) + extension * push
    const bias = 0.026 * dip * (1 - push) + hip * push
    const steady = ramp((t - 0.15) / 0.17) * (1 - ramp((t - 0.35) / 0.29))
    const drift = 0.65 * (d.qpos[0] - 0.01) + 0.18 * d.qvel[0] + 0.28 * d.qpos[5]
    const feedback =
      Math.min(1, Math.max(0, (t - 0.14) / 0.15)) * Math.max(-0.095, Math.min(0.095, drift))
    ctrl.set(initial.ctrl)
    for (const j of [0, 6]) {
      ctrl[j] += (-0.5 * knee + bias) * recover + steady * hips + 0.1642 * cushion
      if (distance) {
        ctrl[j] += counter * counterHip
        ctrl[j + 4] += counter * counterAnkle
      }
      ctrl[j + 3] += knee * recover
      ctrl[j + 4] +=
        (-0.5 * knee - bias + ankle * push) * recover + steady * brace + feedback + 0.1313 * cushion
    }
    ctrl[14] += waist * push * recover + steady * lean + 0.2097 * cushion

    if (distance) ctrl[14] += extraPush * boost[7] + counter * counterLean
    const open = ramp((t + 0.07 - openAt) / openDuration)
    const follow = ramp((t + 0.07 - delay) / duration)
    const lower = ramp((t - 0.595) / 0.946)
    for (let i = 0; i < 7; i++) {
      let target = ctrl[22 + i] + ramp((t - onset[i]) / interval[i]) * (action[i] - ctrl[22 + i])
      if (i === 1) target += open * (widen - target)
      if (i === 2) target += open * (turn - target)
      if (i === 5) target += open * flick
      if (i === 6) target += open * yaw
      const end = finish[i] + lower * (rest[i] - finish[i])
      ctrl[22 + i] = target + follow * (end - target)
      if (distance) ctrl[22 + i] += extraPush * boost[i] + (i === 2 ? counter * counterYaw : 0)
      ctrl[15 + i] = ctrl[22 + i] * mirror[i]
    }
  }
}
export async function makeTrainedWorld(
  engine: Engine,
  xml: Uint8Array,
  range: 'close' | 'long' = 'close',
) {
  const policy = range === 'long' ? longShot : closeShot
  const trainedHoop: Vec3 = [policy.target, 0, 3.05]
  const bytes = await crypto.subtle.digest('SHA-256', new Uint8Array(xml).buffer)
  if (Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('') !== xmlDigest)
    throw new Error('Unrecognized regulation basketball model.')
  const model = new TextDecoder()
    .decode(xml)
    .replace(
      'name="sports_hoop" pos="12.425 0 3.05"',
      'name="sports_hoop" pos="' + trainedHoop.join(' ') + '"',
    )
  return new HumanoidShotWorld(engine, model, {
    initial,
    timestep: 0.002,
    timeoutSeconds: 3.2,
    controller: { holdSeconds: 0.52, drive: shotController(policy) },
    scoreGate: {
      hoopCenter: trainedHoop,
      clearanceRadius: 0.093,
      minReleasedSeconds: 0.2,
      requireBothHands: true,
    },
    upright: { minRootHeight: 0.74, maxRootTilt: 0.15, maxRootSpeed: 0.1, minFootPads: 6 },
  })
}
