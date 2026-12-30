import { Quaternion, Vector3 as V } from 'three'
import type { AthletePose, Side } from '../match/contract'
import { chain, yaw, pitch, shoulderMount, solveArm } from '../match/ik'
import { dt, radius, spot, toeRadius, type Segment, type Parry } from './physics'
import gait from './gait.json'

export type Swing = { yaw: number; lift: number; speed: number }
export type Read = { y: number; z: number; reaction: number }
export type Gait = typeof gait
export type Reaction = { elapsed: number; scored: boolean }
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const ease = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const blend = (t: number, a: number, b: number) => ease((t - a) / (b - a))
export const plantTime = -15 * dt
const approach = -0.44
const scale = 1.48
const xAxis = new V(1, 0, 0)
const upAxis = new V(0, 0, 1)

// Hermite interpolation keeps velocity continuous through the plant and
// recovery. Values are seconds relative to impact, metres and metres/second.
type Key = [time: number, value: number, velocity?: number]
function track(t: number, ...keys: Key[]) {
  if (t <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; ++i) {
    const [end, b, v1 = 0] = keys[i]
    if (t > end) continue
    const [start, a, v0 = 0] = keys[i - 1]
    const d = end - start,
      u = (t - start) / d
    return a + (b - a) * ease(u) + d * u * (1 - u) * ((1 - u) * v0 - u * v1)
  }
  return keys[keys.length - 1][1]
}

// The run-up is oblique to the line of the shot. Stride length and speed
// increase up to the support-foot landing, then the planted leg brakes.
const lane = (s: number, offset: number) => new V(s, offset, 0).applyAxisAngle(upAxis, approach)
function centre(t: number, g: Gait) {
  const s = track(
    t,
    [-1.52, -4.09],
    [-1.24, -3.82, 1.72],
    [-0.96, -3.27, 2.2],
    [-0.68, -2.58, 2.76],
    [-0.407, -1.739, 3.36],
    [plantTime, -0.674, 3.86],
    [0, -0.278, 2.53],
    [0.3, 0.35, 2.1],
    [0.55, 0.803, 1.54],
    [0.81, 1.087, 0.5],
    [1, 1.144],
  )
  const point = lane(s, 0.15)
  point.y =
    track(
      t,
      [-0.23, 0.574, -1.5],
      [0, 0.225, -1.04],
      [0.26, 0.019, -0.12],
      [0.62, 0.073, 0.05],
      [1, 0.09],
    ) *
      blend(t, -0.23, -0.08) +
    point.y * (1 - blend(t, -0.23, -0.08))
  point.z = track(
    t,
    [-1.52, 1.145],
    [-1.38, 1.105],
    [-1.26, 1.135],
    [-1.15, 1.085],
    [-1.01, 1.124],
    [-0.87, 1.072],
    [-0.73, 1.115],
    [-0.59, 1.061],
    [-0.46, 1.097],
    [-0.33, 1.048],
    [-0.219, 1.086],
    [plantTime, g.plantHeight, 0.15],
    [0.005, g.strikeHeight, 0.23],
    [0.12, 1.109, 0.43],
    [0.186, 1.13],
    [0.29, 1.076, -0.86],
    [0.35, 1.049],
    [0.48, 1.105],
    [0.59, 1.078],
    [0.81, 1.126],
    [1, 1.144],
  )
  return point
}

type Boot = { sole: V; heading: number; pitch: number }
const planted = (sole: V, heading = approach): Boot => ({ sole, heading, pitch: 0 })
// Heel lift, knee drive, heel-first descent. The shoe stays motionless
// outside its swing window, even as the hips and chest turn past it.
function stride(t: number, start: number, end: number, from: Boot, to: Boot, rise: number): Boot {
  const u = clamp((t - start) / (end - start))
  const phase = end === plantTime ? u - 0.31 * u * (1 - u) : u
  const sole = from.sole.clone().lerp(to.sole, ease(phase))
  const arc = 16 * u * u * (1 - u) * (1 - u)
  sole.z = rise * arc * (1.36 - 0.72 * u)
  return {
    sole,
    heading: from.heading + (to.heading - from.heading) * ease(u),
    pitch: arc * (1.25 - 1.9 * u) * rise * 4.5,
  }
}

function leftBoot(t: number) {
  const first = planted(lane(-3.59, 0.29)),
    second = planted(lane(-2.28, 0.265))
  const plant = planted(new V(-0.1, 0.33, 0), 0.03)
  if (t < -1.04) return stride(t, -1.51, -1.24, planted(lane(-4.24, 0.325)), first, 0.105)
  if (t < -0.5) return stride(t, -1.04, -0.68, first, second, 0.174)
  if (t < 0.13) return stride(t, -0.5, plantTime, second, plant, 0.205)
  return stride(t, 0.13, 0.531, plant, planted(new V(1.036, 0.267, 0), 0.037), 0.158)
}

const toeForward = 0.119,
  toeHeight = 0.037
function toeOffset(heading: number, angle: number) {
  return new V(toeForward, 0, toeHeight)
    .applyAxisAngle(new V(0, 1, 0), angle)
    .applyAxisAngle(upAxis, heading)
}
function rightBoot(t: number, { lift, speed }: Swing, g: Gait): Boot {
  const first = planted(lane(-3.04, 0.025)),
    last = planted(lane(-1.416, 0.022))
  if (t < -0.766) return stride(t, -1.255, -0.96, planted(lane(-3.94, -0.025)), first, 0.138)
  if (t < -0.252) return stride(t, -0.766, -0.407, first, last, 0.185)
  const landing = planted(new V(0.592, -0.108, 0), -0.08)
  if (t >= 0.286) return stride(t, 0.425, 0.782, landing, planted(new V(1.242, -0.088, 0), -0.13), 0.094)
  const angle = 0.108 + 0.22 * lift
  const gap = radius + toeRadius
  const toeAtImpact = new V(-gap * Math.cos(lift), 0, radius - gap * Math.sin(lift))
  const contact = toeAtImpact.clone().sub(toeOffset(0, angle))
  const before = toeAtImpact
    .clone()
    .add(new V(-speed * dt, 0, 1.7 * dt))
    .sub(toeOffset(0, angle + 14 * dt))
  // The heel folds back towards the hip while the knee moves ahead. The
  // instep sweeps down and forward over the last sample before impact.
  const x = track(
    t,
    [-0.252, last.sole.x],
    [-0.176, -1.299],
    [-0.092, -1.026, 6.1],
    [-dt, before.x, speed],
    [0, contact.x, speed],
    [0.109, g.extension],
    [0.286, landing.sole.x],
  )
  const y = track(
    t,
    [-0.252, last.sole.y],
    [-0.118, 0.28, -3.86],
    [-dt, 0],
    [0.02, 0],
    [0.133, 0.082],
    [0.286, landing.sole.y],
  )
  const z = track(
    t,
    [-0.252, 0],
    [-0.115, g.load],
    [-0.045, 0.3, -5],
    [-dt, before.z, -5],
    [0, contact.z, -1.4],
    [0.054, 0.283, 7.5],
    [0.118, 0.623],
    [0.286, 0],
  )
  const heading = track(
    t,
    [-0.252, last.heading],
    [-0.109, -0.215, 2.45],
    [-dt, 0],
    [0.02, 0],
    [0.135, 0.198],
    [0.286, landing.heading],
  )
  const tilt = track(
    t,
    [-0.252, 0],
    [-0.112, 1.29],
    [-0.045, 0.855, -12],
    [-dt, angle + 14 * dt, -14],
    [0, angle, -14],
    [0.083, -0.283],
    [0.218, 0.17],
    [0.286, 0],
  )
  return { sole: new V(x, y, z), heading, pitch: tilt }
}

export function kickerPose(
  team: Side,
  t: number,
  command: Swing,
  g: Gait = gait,
  reaction?: Reaction,
  bootRecoil?: V,
) {
  const left = leftBoot(t),
    right = rightBoot(t, command, g)
  const world = (v: V) => v.applyAxisAngle(upAxis, command.yaw).setX(v.x + spot)
  const pelvis = world(centre(t, g))
  // Lower the hips slightly for lofted strikes, keeping the kicking knee
  // short of full extension even when the instep contacts lower on the ball.
  pelvis.z -= 0.077 * (command.lift - 0.2) * blend(t, -0.105, 0) * (1 - blend(t, 0, 0.1))
  const run = blend(t, -1.52, -1.19) * (1 - blend(t, -0.46, -0.195))
  const wind = blend(t, -0.38, -0.118),
    release = blend(t, -0.115, 0.12),
    recover = blend(t, 0.13, 0.57)
  // Opposite arm to leading foot. Foot separation determines the phase
  // even when the last stride gets longer or a support foot stays down.
  const balance = 0.53 * blend(t, 0.167, 0.395) * (1 - blend(t, 0.586, 0.85))
  const swing = (run + balance) * Math.tanh(1.18 * right.sole.clone().sub(left.sole).dot(lane(1, 0)))
  // Only respond to a judged result, once the kicking foot is back down.
  // Counter-rotate through the shoulders as the right forearm pumps.
  const after = reaction?.elapsed ?? 0
  const response = blend(after, 0.16, 0.56) * (1 - blend(after, 0.64, 1.24))
  const pump = reaction?.scored ? response : 0
  const exhale = reaction?.scored ? 0 : response
  const hips =
    command.yaw +
    approach * (1 - blend(t, -0.197, 0.043)) +
    0.113 * swing +
    0.243 * blend(t, -0.057, 0.122) * (1 - recover)
  const torsoYaw =
    command.yaw +
    approach * (1 - wind) -
    0.122 * swing +
    0.105 * wind -
    0.434 * release +
    0.329 * recover +
    0.28 * pump -
    0.12 * exhale
  const lean =
    0.055 -
    0.073 * pump +
    0.18 * exhale +
    0.156 * run +
    0.255 * blend(t, -0.102, 0.095) * (1 - blend(t, 0.14, 0.55))
  const roll = -g.strikeRoll * wind * (1 - blend(t, 0.002, 0.34))
  const base = yaw(hips).multiply(new Quaternion().setFromAxisAngle(xAxis, roll))
  const spine = yaw(torsoYaw)
    .multiply(new Quaternion().setFromAxisAngle(xAxis, roll))
    .multiply(pitch(lean))
  const waist = new V(-0.006, 0, 0.055).applyQuaternion(base).add(pelvis)

  function arm(side: number) {
    const { shoulder } = shoulderMount(waist, spine, scale, side)
    // Articulate the upper arm and forearm separately. At the plant, the
    // left arm opens out behind the chest, then swings inward on release.
    const drive = side * swing
    const back = side > 0 ? -0.4 : 0.02
    const through = side > 0 ? 0.53 : -0.78
    const open = side > 0 ? 1.407 : 0.487
    const finish = side > 0 ? 0.21 : 0.69
    const lift = side < 0 ? pump : 0
    const angle =
      -0.235 +
      0.96 * lift +
      0.15 * exhale +
      0.08 * run +
      g.shoulder * drive +
      (back * wind + (through - back) * release - through * recover)
    const spread =
      0.14 +
      0.075 * run +
      open * wind +
      (finish - open) * release -
      finish * recover +
      0.19 * pump +
      0.26 * exhale
    const flex =
      0.48 +
      1.088 * run +
      0.44 * balance +
      0.26 * drive +
      0.24 * wind +
      0.33 * release -
      0.57 * recover +
      1.44 * lift -
      0.15 * exhale
    const upper = new V(
      Math.sin(angle) * Math.cos(spread),
      side * Math.sin(spread),
      -Math.cos(angle) * Math.cos(spread),
    )
    const fore = upper
      .clone()
      .multiplyScalar(Math.cos(flex))
      .addScaledVector(new V(Math.cos(angle), 0, Math.sin(angle)), Math.sin(flex))
    const elbow = upper
      .multiplyScalar(0.1845 * scale)
      .applyQuaternion(spine)
      .add(shoulder)
    const hand = fore
      .multiplyScalar(0.1841 * scale + 0.14)
      .applyQuaternion(spine)
      .add(elbow)
    return { hand, elbow }
  }
  const l = arm(1),
    r = arm(-1)
  const rightFoot = world(right.sole)
  // Equal and opposite impulse at contact. A critically damped response
  // returns the boot to the trained landing path without moving the plant.
  if (bootRecoil && t > 0 && t < 0.18)
    rightFoot.addScaledVector(bootRecoil, t * Math.exp(-t / 0.042) * (1 - blend(t, 0.08, 0.18)))
  return {
    team,
    yaw: hips,
    torsoYaw,
    lean,
    roll,
    pelvis,
    pos: pelvis.clone().setZ(Math.max(0, pelvis.z - 1.13)),
    crouch: clamp((1.1 - pelvis.z) / 0.32),
    leftFoot: world(left.sole),
    rightFoot,
    leftFootYaw: command.yaw + left.heading,
    rightFootYaw: command.yaw + right.heading,
    leftFootPitch: left.pitch,
    rightFootPitch: right.pitch,
    leftHand: l.hand,
    rightHand: r.hand,
    leftElbow: l.elbow,
    rightElbow: r.elbow,
  } satisfies AthletePose
}

export function toe(pose: ReturnType<typeof kickerPose>) {
  return pose.rightFoot.clone().add(toeOffset(pose.rightFootYaw, pose.rightFootPitch))
}

// Observe only the moving ball, once. No access to the shooter's command or
// target. The keeper commits to a push-off and cannot steer in mid-air.
export function readShot(pos: V, velocity: V, reaction: number, errorY: number, errorZ: number): Read {
  const time = Math.max(0, (-0.55 - pos.x) / Math.max(1, velocity.x))
  return {
    reaction,
    y: pos.y + velocity.y * time + errorY,
    z: clamp(pos.z + velocity.z * time - 5.4 * time * time + errorZ, 0.16, 2.45),
  }
}

// Integral of a smooth velocity rise from zero to one. The two feet add
// separate impulses, then neither can change the keeper's airborne velocity.
function push(t: number, start: number, end: number) {
  const d = end - start
  const u = clamp((t - start) / d)
  return d * u ** 3 * (1 - 0.5 * u) + Math.max(0, t - end)
}

export function keeperPose(team: Side, t: number, read?: Read, reaction?: Reaction, parry?: Parry) {
  const age = read ? Math.max(0, t - read.reaction) : 0
  const y = read?.y ?? 0,
    z = read?.z ?? 1
  const side = Math.abs(y) > 0.7 ? Math.sign(y) : 0
  const reset = blend(reaction?.elapsed ?? 0, 0.18, 0.88)
  const reach = ease((age - 0.025) / 0.245) * (side ? 1 : 1 - reset)
  // Set as the striker plants. Move the weight down before committing to a
  // side, so a high and a low shot look identical until the read.
  const guard = 0.248 + 0.027 * Math.sin(11 * t) * (1 - blend(t, -0.34, 0)) + 0.221 * blend(t, -0.36, 0)
  const crouch = guard + 0.052 * blend(age, 0, 0.055)
  const standing = 1.1 - 0.32 * crouch
  const farOff = 0.102
  const stepDown = 0.078
  const takeOff = 0.157
  // Approximate the 2.7 : 1.2 lateral velocity contributions measured in
  // elite keepers. The near leg steps out before it applies force.
  const launch = (9 * push(age, 0, farOff) + 4 * push(age, stepDown, takeOff)) / 13
  const offset = (9 * farOff + 4 * (stepDown + takeOff)) / 26
  const flightAge = age - takeOff
  const speedZ = clamp(0.76 + (z - 0.95) * 1.24, -0.42, 2.16)
  const takeOffHeight = 0.948 + 0.036 * speedZ
  const landingHeight = 0.32
  const airTime = (speedZ + Math.sqrt(speedZ ** 2 + 19.62 * (takeOffHeight - landingHeight))) / 9.81
  const landing = takeOff - offset + airTime
  const slide = Math.max(0, launch - landing)
  const travel = Math.min(launch, landing) + 0.115 * (1 - Math.exp(-slide / 0.115))
  const speedY = clamp((Math.abs(y) - 0.82) / 0.305, 1.35, 4.35)
  const settled = side ? blend(launch, 0.31, 0.57) : 0
  const tilt = clamp(1.49 - 0.5 * (z - 0.58), 0.86, 1.46)
  // Let the slide finish first. Fold the top leg under the body and
  // brace the lower palm on the turf before pushing the chest upright.
  const braceDown = reset * blend(slide, 0, 0.19)
  const rise = blend(braceDown, 0.16, 1)
  // Small alternating weight shifts follow the run-up. Settle between the
  // feet before impact, with both shoes remaining level on the line.
  const shuffle = Math.sin(3.6 * Math.PI * t) * (1 - blend(t, -0.38, -0.085))
  const roll =
    0.037 * shuffle +
    side * (tilt * blend(age, 0.035, 0.375) + (1.51 - tilt) * blend(launch, 0.27, 0.51) - 0.68 * rise)
  const give = parry ? parry.elapsed * Math.exp(-parry.elapsed / 0.068) : 0
  const recoil = parry ? parry.recoil.x * give : 0
  const lean = 0.165 * (1 - reach) + 0.16 * rise - (parry?.side ? 0.52 : 1.32) * recoil
  const flight = (s: number) => takeOffHeight + speedZ * s - 4.905 * s * s
  const absorb = airTime - 0.06
  const height =
    flightAge < 0
      ? track(age, [0.055, standing], [takeOff, takeOffHeight, speedZ])
      : flightAge <= absorb
        ? flight(flightAge)
        : track(
            flightAge,
            [absorb, flight(absorb), speedZ - 9.81 * absorb],
            [airTime + 0.06, landingHeight],
          )
  const pelvis = new V(
    (side ? -0.93 * travel : -0.09 * reach) + 0.22 * recoil,
    0.046 * shuffle + (side ? side * speedY * travel : y * 0.215 * reach),
    side ? height + 0.135 * rise : standing + (z - 1) * 0.094 * reach,
  )
  const base = yaw(Math.PI).multiply(new Quaternion().setFromAxisAngle(xAxis, roll))
  const spine = base.clone().multiply(pitch(lean))
  const up = new V(0, 0, 1).applyQuaternion(base)
  const right = new V(0, -1, 0).applyQuaternion(base)
  const waist = new V(-0.006, 0, 0.055).applyQuaternion(base).add(pelvis)
  const chest = new V(0.004, 0, 0.24493).multiplyScalar(scale).applyQuaternion(spine).add(waist)
  const neck = new V(0, 0, 1).applyQuaternion(spine)
  const parts: Segment[] = [
    { a: pelvis, b: chest, radius: 0.195 },
    {
      a: chest.clone().addScaledVector(neck, 0.15),
      b: chest.clone().addScaledVector(neck, 0.24),
      radius: 0.12,
    },
  ]
  const limb = (sign: -1 | 1) => {
    const { shoulder } = shoulderMount(waist, spine, scale, -sign)
    const hand = shoulder.clone().add(new V(-0.34, sign * 0.156, -0.366 + 0.042 * sign * shuffle))
    const target = new V(-0.64, y + sign * 0.145, z - sign * side * 0.145)
    const rest = sign === side ? new V(-0.215, side * 0.618, 0.094) : new V(-0.427, side * 0.381, -0.138)
    const brace = sign === side ? blend(launch, landing - 0.155, landing + 0.045) : 0
    const extension = target.sub(shoulder).clampLength(0, 0.671).lerp(rest, Math.max(brace, settled))
    // Reach with the near hand first. The second hand tracks behind it.
    const leading = side === sign ? ease((age - 0.014) / 0.238) : reach
    hand.lerp(extension.add(shoulder), leading)
    if (parry?.side === sign)
      hand.addScaledVector(parry.recoil, give).sub(shoulder).clampLength(0, 0.671).add(shoulder)
    if (braceDown) {
      const support = sign === side
      const anchor = new V(
        pelvis.x - (support ? 0.285 : 0.52),
        pelvis.y + side * (support ? 0.61 : 0.035),
        support ? 0.085 : 0.37 + 0.13 * rise,
      )
      hand.lerp(anchor, support ? blend(braceDown, 0, 0.48) : braceDown)
      hand.sub(shoulder).clampLength(0, 0.67).add(shoulder)
    }
    hand.z = Math.max(0.115 - 0.03 * braceDown, hand.z)
    // Turn the bend plane with the reaching arm. A fixed hint can become
    // parallel with the reach and flip the elbow halfway through a dive.
    const turn = new Quaternion().setFromUnitVectors(
      new V(-1, 0, 0),
      hand.clone().sub(shoulder).normalize(),
    )
    const elbowOpen = 0.47 + 0.45 * reach
    const pole = right
      .clone()
      .multiplyScalar(sign * Math.sin(elbowOpen))
      .addScaledVector(up, -Math.cos(elbowOpen))
      .applyQuaternion(turn)
    // Rotate the lower elbow away from the turf before the forearm
    // folds back into a supporting position.
    if (side === sign && reaction) {
      const prop = blend(reaction.elapsed, 0.025, 0.3) * blend(launch, landing - 0.14, landing + 0.1)
      pole.lerp(new V(-1, -side * 0.35, 0.42), prop)
    }
    const { elbow } = solveArm(shoulder, hand, pole, scale, -sign)
    const hip = pelvis
      .clone()
      .addScaledVector(right, sign * 0.11645 * scale)
      .addScaledVector(up, -0.13317 * scale)
    const foot = new V(0, sign * 0.346, 0)
    let footRoll = 0
    if (side) {
      const near = sign === side
      if (near) {
        const step = clamp(age / stepDown)
        foot.y += side * 0.139 * ease(step)
        foot.z = 0.034 * Math.sin(Math.PI * step) ** 2
        if (step === 1) foot.z = 0
      }
      // Let the upper leg fold as the hip rolls on to the turf.
      const tuck = sign === side ? 0 : blend(launch, 0.13, 0.39)
      const trail = hip
        .clone()
        .addScaledVector(up, -0.763 + 0.257 * tuck)
        .addScaledVector(right, sign * (0.092 - 0.16 * settled))
      trail.x += 0.147 * sign * side + 0.348 * tuck
      foot.lerp(trail, near ? blend(age, takeOff, 0.314) : blend(age, farOff, 0.234))
      if (braceDown) {
        const floor = pelvis.clone()
        const support = sign === side
        floor.x += support ? 0.147 : 0.07
        floor.y -= side * (support ? 0.88 : 0.45)
        floor.z = support ? 0.08 : 0.1
        foot.lerp(floor, braceDown)
      }
      const free = near ? blend(age, takeOff, 0.205) : blend(age, farOff, 0.15)
      footRoll = roll * free
      foot.z = Math.max(0.071 * Math.abs(Math.sin(footRoll)), foot.z)
    }
    const shoe = yaw(Math.PI)
      .multiply(new Quaternion().setFromAxisAngle(xAxis, footRoll))
      .multiply(yaw(-sign * 0.09))
    const ankleOffset = new V(-0.031, 0, 0.0355).multiplyScalar(scale).applyQuaternion(shoe)
    const ankle = foot.clone().add(ankleOffset)
    const [knee] = chain(
      hip,
      ankle,
      new V(-1, 0, 0).addScaledVector(right, sign * 0.14),
      0.306 * scale,
      0.31757 * scale,
    )
    parts.push(
      { a: shoulder, b: elbow, radius: 0.082, arm: sign },
      { a: elbow, b: hand, radius: 0.076, arm: sign },
      { a: hand, b: hand, radius: 0.115, arm: sign },
      { a: hip, b: knee, radius: 0.105 },
      { a: knee, b: ankle, radius: 0.082 },
      { a: ankle, b: ankle.clone().add(new V(0.165, 0, 0).applyQuaternion(shoe)), radius: 0.056 },
    )
    return { hand, elbow, foot, footRoll }
  }
  const left = limb(-1),
    rightLimb = limb(1)
  const pose = {
    team,
    yaw: Math.PI,
    crouch,
    lean,
    roll,
    pelvis,
    pos: new V(pelvis.x, pelvis.y, Math.max(0, pelvis.z - standing)),
    leftHand: left.hand,
    leftElbow: left.elbow,
    rightElbow: rightLimb.elbow,
    rightHand: rightLimb.hand,
    leftFoot: left.foot,
    rightFoot: rightLimb.foot,
    leftFootRoll: left.footRoll,
    rightFootRoll: rightLimb.footRoll,
  } satisfies AthletePose
  return { pose, parts }
}
