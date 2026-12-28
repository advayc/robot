import { Vector3 as V } from 'three'
import { clamp, dt, smooth, type Robot } from './physics'
import { aim, type Attack, type Policy } from './policy'

const idle = new V(),
  rear = new V(),
  release = new V(),
  drive = new V()
export const driveTime = 0.1
export const followTime = 0.42

function change(a: number, b: number, rate: number) {
  return a + clamp(b - a, -rate * dt, rate * dt)
}

export function pose(p: Robot, time: number, pickup: V | null, load: number, push: number) {
  const speed = p.velocity.length()
  const step = Math.sin(time * 12.5 + p.id) * Math.min(1, speed / 2.6)
  const slip = p.defense === 'slip'
  const duck = p.defense === 'duck'
  const reaching = p.defense === 'catch'
  const follow = p.follow / followTime
  const brace = Math.sin((Math.PI * p.landing) / 0.27)
  const hit = !p.active
  p.scoop = change(p.scoop, pickup ? 1 : 0, 3.4)
  const low = smooth(p.scoop)
  const stance = 0.14 + 0.055 * speed + 0.03 * step + 0.4 * brace
  const bend = duck || hit ? 1 : slip ? 0.64 : p.pos.z > 0 ? 0.08 : stance + 0.35 * load - 0.28 * push
  p.crouch = change(p.crouch, clamp(Math.max(low, bend), 0, 1), 5.4)
  p.lean = change(
    p.lean,
    hit ? -0.34 : duck ? 1.11 : low * 1.16 + 0.11 - 0.23 * load + 0.28 * follow,
    5.7,
  )
  const lateral = p.velocity.y * Math.cos(p.yaw) - p.velocity.x * Math.sin(p.yaw)
  p.roll = change(p.roll, clamp(-lateral * (slip ? 0.132 : 0.048), -0.47, 0.47) + load * 0.11, 5.5)
  p.local(p.pelvis, -0.07 * low, 0, 1.1 - 0.32 * p.crouch - 0.242 * low)
  p.anticipation = change(p.anticipation, +reaching, 6.9)
  const h = p.pelvis.z - p.pos.z
  for (const side of [-1, 1]) {
    const hand = side < 0 ? p.rightHand : p.leftHand
    p.local(idle, 0.34 + 0.095 * side * step, 0.297 * side, h + 0.054 + 0.072 * side * step)
    if (slip || duck || hit) idle.lerp(p.local(rear, 0.14, 0.55 * side, h - 0.15), 0.75)
    idle.lerp(p.local(rear, 0.34, 0.226 * side, 0.13), low)
    if (pickup && low > 0.6) {
      const x = pickup.x - 0.03 * Math.cos(p.yaw) - side * 0.091 * Math.sin(p.yaw)
      const y = pickup.y - 0.03 * Math.sin(p.yaw) + side * 0.091 * Math.cos(p.yaw)
      idle.lerp(rear.set(x, y, pickup.z + 0.018), smooth((low - 0.6) / 0.4))
    }
    if (p.anticipation) {
      const d = p.pocket.clone().sub(p.pos)
      const yaw = p.yaw
      const y = clamp(-d.x * Math.sin(yaw) + d.y * Math.cos(yaw), -0.18, 0.18)
      p.local(rear, 0.5, y + side * 0.095, clamp(d.z, 0.94, 1.56))
      idle.lerp(rear, smooth(p.anticipation))
    }
    if (follow) {
      if (side < 0) {
        const cross = smooth((1 - follow) / 0.64)
        idle.lerp(
          p.local(rear, 0.61 - 0.23 * cross, -0.2 + 0.45 * cross, h + 0.39 - 0.42 * cross),
          smooth(follow / 0.54),
        )
      } else idle.lerp(p.local(rear, -0.16, 0.38, h - 0.07), follow)
    }
    if (!hand.lengthSq()) hand.copy(idle)
    else hand.add(idle.sub(hand).clampLength(0, 6.5 * dt))
    const shoulder = p.shoulder(rear, side)
    hand.sub(shoulder).clampLength(0, 0.682).add(shoulder)
  }
}

export function grip(p: Robot, ball: V, amount: number) {
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  p.rightHand.set(ball.x - 0.03 * c + 0.091 * s, ball.y - 0.03 * s - 0.091 * c, ball.z)
  p.leftHand.lerp(idle.set(ball.x - 0.03 * c - 0.091 * s, ball.y - 0.03 * s + 0.091 * c, ball.z), amount)
}

export function throwPose(
  p: Robot,
  shot: Attack,
  policy: Policy,
  ball: V,
  velocity: V,
  start: V,
  held: number,
  remaining: number,
) {
  const raised = shot.style === 'Overhand'
  const side = raised ? -0.255 : -0.51
  const high = raised ? 1.69 : 1.12
  const load = smooth(1 - (remaining - driveTime) / (shot.windup - driveTime))
  const fake = shot.fake ? Math.sin(Math.PI * clamp((held - 0.45) / 0.44, 0, 1)) : 0
  p.local(ball, 0.385 - fake * 0.2, -0.09 - fake * 0.205, p.pelvis.z - p.pos.z + 0.12 + 0.245 * fake)
  ball.lerp(p.local(rear, start.x, start.y, start.z), 1 - smooth(held / (start.z < 0.5 ? 0.235 : 0.32)))
  p.local(rear, -0.255, side, high)
  ball.lerp(rear, load)
  // Sweep outside the shoulder instead of cutting through the chest.
  const sweep = 0.255 * Math.sin(Math.PI * load)
  ball.x += sweep * Math.sin(p.yaw)
  ball.y -= sweep * Math.cos(p.yaw)
  // Start the overhand lift before the hand passes the shoulder plane.
  // A purely lateral reach leaves the elbow hinge indeterminate.
  if (raised) ball.z += 0.19 * Math.sin(Math.PI * load)
  const u = clamp(1 - remaining / driveTime, 0, 1)
  if (u > 0) {
    // Cubic hand drive. The release tangent is the solved launch velocity,
    // so releasing the grip does not insert a position or speed discontinuity.
    p.local(release, raised ? 0.69 : 0.65, raised ? -0.24 : -0.37, raised ? 1.57 : 1.17)
    aim(shot, policy, release, velocity)
    drive.subVectors(velocity, p.velocity)
    ball.lerpVectors(rear, release, smooth(u)).addScaledVector(drive, driveTime * u * u * (u - 1))
    const arc = (raised ? 0.12 : 0.035) * Math.sin(Math.PI * u) ** 2
    ball.x += arc * Math.sin(p.yaw)
    ball.y -= arc * Math.cos(p.yaw)
    if (!raised) ball.z -= 0.045 * Math.sin(Math.PI * u) ** 2
  }
  // Bring the grip in if standing up or turning would otherwise pull it
  // outside the rigid arm's reach. Hands stay on the same carried ball.
  if (held < 0.41) {
    const shoulder = p.shoulder(rear, -1)
    const offset = idle.set(
      0.03 * Math.cos(p.yaw) - 0.091 * Math.sin(p.yaw),
      0.03 * Math.sin(p.yaw) + 0.091 * Math.cos(p.yaw),
      0,
    )
    shoulder.add(offset)
    ball.sub(shoulder).clampLength(0, 0.68).add(shoulder)
  }
  const free = Math.max(load, fake)
  grip(p, ball, 1 - free)
  p.rightHand.lerp(
    idle.copy(ball).addScaledVector(rear.set(Math.cos(p.yaw), Math.sin(p.yaw), 0), -0.095),
    free,
  )
  p.leftHand.lerp(p.local(idle, 0.53 - 0.68 * u, 0.28, 1.32 - 0.35 * u), free)
}
