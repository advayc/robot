import { Vector3 as V } from 'three'
import type { AthletePose, Side } from '../match/contract'
import { chain, unit } from '../match/ik'
import { radius, spot, toeRadius, type Segment } from './physics'

export type Swing = { yaw: number; lift: number; speed: number }
export type Read = { y: number; z: number; reaction: number }
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const ease = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const toeForward = 0.107
const toeHeight = 0.049

function local(yaw: number, x: number, y: number, z: number) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return new V(spot + x * c - y * s, x * s + y * c, z)
}

// In the striking leg's frame, each planted foot stays at a fixed world point
// until toe-off. The last left plant is beside the ball through the downswing.
function step(t: number, start: number, end: number, from: number, to: number, rise: number) {
  const u = ease((t - start) / (end - start))
  return { x: from + (to - from) * u, z: 4 * rise * u * (1 - u) }
}

function plant(t: number) {
  if (t < -1) return step(t, -1.46, -1.16, -3.53, -2.92, 0.09)
  if (t < -0.5) return step(t, -0.97, -0.65, -2.92, -1.78, 0.15)
  if (t < 0.2) return step(t, -0.47, -0.12, -1.78, -0.14, 0.22)
  return step(t, 0.2, 0.56, -0.14, 0.73, 0.12)
}

function swingFoot(t: number, { lift, speed }: Swing) {
  if (t < -0.8) return step(t, -1.22, -0.91, -3.31, -2.43, 0.13)
  if (t < -0.24) return step(t, -0.73, -0.39, -2.43, -1.07, 0.19)
  if (t < -0.11) {
    const u = ease((t + 0.24) / 0.13)
    return { x: -1.07 - 0.1 * u, z: 0.38 * u }
  }
  const x = -toeForward - (radius + toeRadius) * Math.cos(lift)
  const z = radius - toeHeight - (radius + toeRadius) * Math.sin(lift)
  if (t < 0) {
    // Cubic Hermite downswing into a constant-speed contact window.
    const d = 0.085,
      u = clamp((t + 0.11) / d)
    const end = x - speed * 0.025
    return {
      x: -1.17 + (end + 1.17) * ease(u) + d * speed * u * u * (u - 1) + speed * Math.max(0, t + 0.025),
      z: 0.38 + (z - 0.38) * ease(u),
    }
  }
  const finish = x + speed * 0.048
  if (t < 0.105) {
    const u = clamp(t / 0.096)
    return { x: x + (finish - x) * u * (2 - u), z: z + (0.53 - z) * ease(t / 0.105) }
  }
  const recover = ease((t - 0.105) / 0.265)
  return { x: finish + (0.46 - finish) * recover, z: 0.53 * (1 - recover) }
}

export function kickerPose(team: Side, t: number, command: Swing) {
  const { yaw } = command
  const run = clamp((t + 1.45) / 1.45)
  const x = -3.45 + 3.15 * run ** 1.55 + 0.89 * (1 - (1 - clamp(t / 0.55)) ** 2)
  const motion = ease((t + 1.55) / 0.45) * (1 - ease((t - 0.2) / 0.5))
  const load = ease((t + 0.35) / 0.23) * (1 - ease((t - 0.065) / 0.32))
  const stride = Math.sin((t + 0.12) * Math.PI * 3.9) * motion * (1 - load)
  const pos = local(yaw, x, 0.155 + 0.035 * stride + 0.04 * load, 0)
  const crouch = 0.09 + 0.23 * motion + 0.31 * load + 0.1 * stride ** 2
  const left = plant(t),
    right = swingFoot(t, command)
  const arm = (side: number) =>
    local(
      yaw,
      x + 0.18 + side * (0.31 * stride + 0.29 * load * (1 - 2 * ease((t + 0.1) / 0.22))),
      0.155 + side * (0.34 + 0.36 * load),
      0.95 - 0.32 * crouch + 0.19 * motion + 0.21 * load,
    )
  return {
    team,
    yaw,
    pos,
    crouch,
    lean: 0.05 + 0.17 * motion + 0.16 * ease((t + 0.06) / 0.2) * (1 - ease((t - 0.14) / 0.35)),
    roll: -0.12 * load,
    leftFoot: local(yaw, left.x, 0.31, left.z),
    rightFoot: local(yaw, right.x, 0, right.z),
    leftHand: arm(1),
    rightHand: arm(-1),
  } satisfies AthletePose
}

export function toe(pose: ReturnType<typeof kickerPose>) {
  return pose.rightFoot
    .clone()
    .add(new V(toeForward * Math.cos(pose.yaw), toeForward * Math.sin(pose.yaw), toeHeight))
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

export function keeperPose(team: Side, t: number, read?: Read) {
  const age = read ? Math.max(0, t - read.reaction) : 0
  const reach = ease((age - 0.025) / 0.245)
  const y = read?.y ?? 0,
    z = read?.z ?? 1
  const side = Math.abs(y) > 0.7 ? Math.sign(y) : 0
  const launch = Math.max(0, age - 0.068)
  const guard = 0.49 + 0.055 * Math.sin(13 * Math.min(t, 0)) + 0.19 * ease((t + 0.33) / 0.33)
  const crouch = guard + 0.14 * ease(age / 0.068)
  const speedZ = clamp(1.05 + (z - 0.95) * 1.26, 0, 2.5)
  const standing = 1.1 - 0.32 * crouch
  const landingHeight = 0.32
  const landing = (speedZ + Math.sqrt(speedZ ** 2 + 19.62 * (standing - landingHeight))) / 9.81
  const slide = Math.max(0, launch - landing)
  const travel = Math.min(launch, landing) + 0.115 * (1 - Math.exp(-slide / 0.115))
  const speedY = clamp((Math.abs(y) - 0.82) / 0.305, 1.35, 4.35)
  const settled = ease((launch - 0.31) / 0.26)
  const tilt = clamp(1.49 - 0.5 * (z - 0.58), 0.86, 1.46)
  const roll = side * (tilt * ease((age - 0.035) / 0.34) + (1.51 - tilt) * ease((launch - 0.27) / 0.24))
  const pelvis = new V(
    side ? -0.93 * travel : -0.09 * reach,
    side ? side * speedY * travel : y * 0.32 * reach,
    side
      ? Math.max(landingHeight, standing + speedZ * launch - 4.905 * launch ** 2)
      : standing + (z - 1) * 0.13 * reach,
  )
  // For a -X-facing robot a positive local roll tilts its head toward +Y.
  const up = new V(0, Math.sin(roll), Math.cos(roll))
  const right = new V(0, Math.cos(roll), -Math.sin(roll))
  // Match the scaled G1 link offsets in MatchAthlete. Use its two-bone solver
  // for the collision capsules too, so a bent arm does not block empty space.
  const scale = 1.48
  const chest = pelvis.clone().addScaledVector(up, 0.055 + 0.24493 * scale)
  const parts: Segment[] = [
    { a: pelvis, b: chest, radius: 0.195 },
    {
      a: chest.clone().addScaledVector(up, 0.15),
      b: chest.clone().addScaledVector(up, 0.24),
      radius: 0.12,
    },
  ]
  const limb = (sign: number) => {
    const shoulder = chest.clone().addScaledVector(right, 0.14061 * scale * sign)
    const hand = shoulder.clone().add(new V(-0.29, sign * 0.33, -0.37))
    const target = new V(-0.74, y + sign * 0.145, z - sign * side * 0.145)
    // Extend the lower arm along the turf to brace the landing.
    const rest = new V(-0.26, side * 0.57, sign === side ? 0.06 : 0.17)
    const brace = sign === side ? ease((launch - landing + 0.155) / 0.2) : 0
    const extension = target.sub(shoulder).clampLength(0, 0.68).lerp(rest, Math.max(brace, settled))
    hand.lerp(extension.add(shoulder), reach)
    hand.z = Math.max(0.105, hand.z)
    const hip = pelvis
      .clone()
      .addScaledVector(right, sign * 0.11645 * scale)
      .addScaledVector(up, -0.13317 * scale)
    const foot = new V(0, sign * 0.32, 0)
    if (side) {
      const trail = hip
        .clone()
        .addScaledVector(up, -0.73)
        .addScaledVector(right, sign * 0.1)
      trail.x += 0.18 * sign * side
      trail.z = Math.max(0.065 * Math.abs(up.y), trail.z)
      foot.lerp(trail, ease(launch / 0.24))
    }
    const fingers = hand.clone().sub(shoulder).normalize()
    const wrist = hand.clone().addScaledVector(fingers, -0.14)
    const pole = unit(fingers, right).addScaledVector(right, sign * 0.29 * scale)
    const [elbow] = chain(shoulder, wrist, pole, 0.1845 * scale, 0.18428 * scale)
    const ankle = foot.clone().addScaledVector(up, 0.0355 * scale)
    ankle.x += 0.031 * scale
    const [knee] = chain(
      hip,
      ankle,
      new V(-1, 0, 0).addScaledVector(right, sign * 0.14),
      0.306 * scale,
      0.31757 * scale,
    )
    parts.push(
      { a: shoulder, b: elbow, radius: 0.082 },
      { a: elbow, b: hand, radius: 0.076 },
      { a: hand, b: hand, radius: 0.115 },
      { a: hip, b: knee, radius: 0.105 },
      { a: knee, b: ankle, radius: 0.082 },
      { a: ankle, b: ankle.clone().add(new V(-0.165, 0, 0)), radius: 0.056 },
    )
    return { hand, foot }
  }
  const left = limb(-1),
    rightLimb = limb(1)
  const pose = {
    team,
    yaw: Math.PI,
    crouch,
    roll,
    pelvis,
    pos: new V(pelvis.x, pelvis.y, Math.max(0, pelvis.z - standing)),
    leftHand: left.hand,
    rightHand: rightLimb.hand,
    leftFoot: left.foot,
    rightFoot: rightLimb.foot,
  } satisfies AthletePose
  return { pose, parts }
}
