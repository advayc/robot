import { Vector3 as V } from 'three'
import { clamp, dt, smooth, type Robot } from './physics'
import { aim, type Attack, type Policy } from './policy'

const idle = new V(),
  rear = new V(),
  shoulder = new V(),
  axis = new V(),
  pole = new V(),
  previous = new V(),
  cross = new V()
const driveTime = 12 * dt
export const followTime = 0.54
export const exitTime = 0.92

function change(a: number, b: number, rate: number) {
  return a + clamp((b - a) * 0.26, -rate * dt, rate * dt)
}

function reachable(p: Robot, hand: V, side: number) {
  p.shoulder(shoulder, side)
  hand.sub(shoulder).clampLength(0.185, 0.678).add(shoulder)
}

// Approximate the G1 hinge by two links including its flexing palm.
// Carry the previous bend plane through near-vertical arm reaches.
export function elbows(p: Robot, cock = 0) {
  for (const side of [-1, 1]) {
    const elbow = side < 0 ? p.rightElbow : p.leftElbow
    const hand = side < 0 ? p.rightHand : p.leftHand
    const load = side < 0 ? cock : 0
    p.shoulder(shoulder, side)
    axis.subVectors(hand, shoulder)
    const d = Math.max(0.01, axis.length())
    axis.normalize()
    const forward = -0.15 + 0.71 * load
    const lateral = side * (0.45 + 0.55 * load)
    const c = Math.cos(p.heading),
      s = Math.sin(p.heading)
    pole.set(forward * c - lateral * s, forward * s + lateral * c, -1 + 0.95 * load)
    pole.addScaledVector(axis, -pole.dot(axis)).normalize()
    if (elbow.lengthSq()) {
      previous.subVectors(elbow, shoulder)
      previous.addScaledVector(axis, -previous.dot(axis)).normalize()
      const angle = Math.atan2(cross.crossVectors(previous, pole).dot(axis), previous.dot(pole))
      const limit = dt * 12
      if (Math.abs(angle) > limit) {
        const step = Math.sign(angle) * limit
        pole
          .copy(previous)
          .multiplyScalar(Math.cos(step))
          .addScaledVector(cross.crossVectors(axis, previous), Math.sin(step))
      }
    }
    const flex = -1.52 * Math.max(0, 1 - d / 0.35)
    const upper = 0.1845 * 1.48
    const lower = Math.hypot(0.20424 + 0.20808 * Math.cos(flex), -0.0148 - 0.20808 * Math.sin(flex))
    const along = (upper ** 2 - lower ** 2 + d ** 2) / (2 * d)
    elbow
      .copy(shoulder)
      .addScaledVector(axis, along)
      .addScaledVector(pole, Math.sqrt(Math.max(0, upper ** 2 - along ** 2)))
  }
}

export function pose(p: Robot, pickup: V | null, remaining = Infinity, prepare = 0) {
  const speed = p.velocity.length()
  const slip = p.defense === 'slip'
  const duck = p.defense === 'duck'
  const reaching = p.defense === 'catch'
  const brace = Math.sin((Math.PI * p.landing) / 0.27)
  // An eliminated thrower finishes the throw. A struck defender first
  // absorbs the impact at the knees, then signals the exit with a raised hand.
  const leaving = !p.active
  const sinceHit = exitTime - p.exit
  const recoil = leaving && !p.caughtOut ? 1 - smooth((sinceHit - 0.14) / 0.36) : 0
  const signal = leaving ? smooth((sinceHit - 0.18) / 0.44) * (1 - smooth((sinceHit - 1.32) / 0.52)) : 0
  if (pickup) p.scoopTarget.copy(pickup)
  p.scoop = clamp(p.scoop + (pickup ? 3.5 : -3.2) * dt, 0, 1)
  p.feet.update(p, remaining)
  const step = p.feet.swing
  const low = smooth(p.scoop)
  const elapsed = p.follow ? followTime - p.follow : -remaining
  const recover = p.follow ? smooth(p.follow / 0.42) : 1
  // Turn the hips open ahead of the chest, pull the free arm back, and
  // bring the throwing shoulder through over the braced opposite foot.
  const load = smooth((elapsed + 0.52) / 0.31) * recover
  const hips = smooth((elapsed + 0.21) / 0.225) * recover
  const chest = smooth((elapsed + 0.162) / 0.201) * recover
  const transfer = smooth((elapsed + 0.235) / 0.29) * recover
  const cushion =
    p.catchAge < 0.36
      ? smooth(p.catchAge / 0.09) *
        (1 - smooth((p.catchAge - 0.09) / 0.27)) *
        Math.min(1, p.catchVelocity.length() / 4)
      : 0
  p.yaw = p.heading - 0.44 * load + 0.55 * hips
  p.torsoYaw = p.heading - 0.975 * load + 1.41 * chest + 0.1 * step * (1 - load)
  p.ready = change(p.ready, prepare, 4)
  p.evade = change(p.evade, slip || duck ? 1 : recoil, 6)
  const stance = 0.16 + 0.049 * speed + 0.4 * brace + 0.15 * p.ready + 0.24 * cushion
  const bend = duck ? 1 : slip ? 0.6 : p.pos.z > 0 ? 0.07 : stance + 0.36 * load - 0.29 * hips
  p.crouch = change(p.crouch, clamp(Math.max(low, bend, recoil), 0, 1), 6.5)
  const forward = p.velocity.y * Math.sin(p.heading) + p.velocity.x * Math.cos(p.heading)
  const lateral = p.velocity.y * Math.cos(p.heading) - p.velocity.x * Math.sin(p.heading)
  p.lean = change(
    p.lean,
    duck
      ? 1.11
      : 0.13 + low * 1.19 + 0.041 * forward - 0.24 * load + 0.56 * chest - 0.47 * recoil - 0.13 * cushion,
    6.8,
  )
  p.roll = change(
    p.roll,
    clamp(-lateral * (slip ? 0.11 : 0.052), -0.37, 0.37) + 0.083 * load - 0.16 * chest,
    4.7,
  )
  const shift = -0.105 * load + 0.247 * transfer - 0.037 * cushion
  p.local(p.pelvis, shift - 0.07 * low, 0.51 * shift, 1.1 - 0.32 * p.crouch - 0.242 * low + p.feet.bob)
  p.feet.support(p)
  p.anticipation = clamp(p.anticipation + (reaching ? 8.25 : -5.4) * dt, 0, 1)
  const h = p.pelvis.z - p.pos.z
  for (const side of [-1, 1]) {
    const hand = side < 0 ? p.rightHand : p.leftHand
    p.local(
      idle,
      0.32 - 0.16 * side * step,
      0.3 * side,
      h + 0.075 - 0.108 * side * step + 0.087 * p.ready,
    )
    if (p.evade) idle.lerp(p.local(rear, 0.15, 0.52 * side, h - 0.12), p.evade)
    idle.lerp(p.local(rear, 0.34, 0.226 * side, 0.13), low)
    // A bounce can put the ball above the tracking speed for one tick.
    // Release the last reach with the squat instead of snapping the arms
    // back to the centre of the stance and immediately reaching out again.
    if (low > 0.6) {
      const target = p.scoopTarget
      const c = Math.cos(p.heading),
        s = Math.sin(p.heading)
      const x = target.x - 0.03 * c - side * 0.091 * s
      const y = target.y - 0.03 * s + side * 0.091 * c
      idle.lerp(rear.set(x, y, target.z + 0.018), smooth((low - 0.6) / 0.4))
    }
    if (p.anticipation) {
      const d = rear.subVectors(p.pocket, p.pos)
      const y = clamp(-d.x * Math.sin(p.heading) + d.y * Math.cos(p.heading), -0.2, 0.2)
      p.local(rear, 0.5, y + side * 0.095, clamp(d.z, 0.89, 1.56))
      idle.lerp(rear, smooth(p.anticipation))
    }
    // After release the palm keeps travelling along the outgoing tangent
    // before folding diagonally over the opposite thigh and returning to guard.
    if (p.follow) {
      if (side < 0) {
        const through = smooth((elapsed - 0.008) / 0.186)
        const reach = 0.008 * (1 - Math.exp(-elapsed / 0.008))
        rear.copy(p.releaseHand).addScaledVector(p.releaseVelocity, reach)
        rear.lerp(p.local(axis, 0.405, 0.135, h - 0.055), through)
      } else p.local(rear, -0.018, 0.36, h + 0.055)
      idle.lerp(rear, smooth(p.follow / 0.34))
    }
    if (signal) {
      if (side > 0) p.local(rear, 0.12, 0.39 + 0.16 * Math.sin(Math.PI * signal), h + 0.98)
      else p.local(rear, 0.11 + 0.16 * step, -0.31, h - 0.16 + 0.13 * step)
      idle.lerp(rear, signal)
    }
    // Carry wrist momentum through both ends of an interrupted scoop or
    // dodge. A bouncing ball can bring a retreating wrist back into play.
    const travel = side < 0 ? p.rightTravel : p.leftTravel
    previous.copy(hand)
    if (!hand.lengthSq() || (side < 0 && p.follow)) hand.copy(idle)
    else {
      idle.sub(hand)
      if (
        p.active &&
        p.defense === 'guard' &&
        (!pickup || low < 0.65) &&
        !p.follow &&
        remaining === Infinity &&
        (p.scoop > 0 || p.evade > 0.01 || p.anticipation > 0)
      ) {
        idle.multiplyScalar(0.22).addScaledVector(travel, 0.52)
      }
      hand.add(idle.clampLength(0, 7.2 * dt))
    }
    reachable(p, hand, side)
    travel.subVectors(hand, previous)
  }
}

// Cached in the carrier's frame. Acquiring possession preserves both palms
// and the actual ball offset from the catch or pickup on the preceding tick.
function relative(p: Robot, v: V, out: V) {
  const c = Math.cos(p.heading),
    s = Math.sin(p.heading)
  const dx = v.x - p.pos.x,
    dy = v.y - p.pos.y
  out.set(c * dx + s * dy, c * dy - s * dx, v.z - p.pos.z)
}

export class Grip {
  private right = new V()
  private left = new V()
  private offset = new V()
  private driveStart = new V()
  private driving = false
  private lastHand = new V()

  take(p: Robot, ball: V) {
    this.driving = false
    relative(p, p.rightHand, this.right)
    relative(p, p.leftHand, this.left)
    relative(p, ball, this.offset)
    this.offset.sub(this.right)
  }

  carry(p: Robot, shot: Attack, policy: Policy, ball: V, velocity: V, held: number, remaining: number) {
    const raised = shot.style === 'Overhand'
    const load = smooth((shot.windup - remaining) / (shot.windup - driveTime))
    const pump =
      shot.fake && remaining < Infinity ? Math.sin(Math.PI * clamp((held - 0.45) / 0.44, 0, 1)) ** 2 : 0
    const gather = smooth(held / (this.right.z < 0.5 ? 0.31 : 0.24))
    const give = p.catchAge < 0.24 ? p.catchAge * Math.exp(-p.catchAge / 0.07) : 0
    const h = p.pelvis.z - p.pos.z
    const free = Math.max(load, pump)
    const unwind = smooth(1 - remaining / 0.18)
    const c = Math.cos(p.heading),
      s = Math.sin(p.heading)
    const settle = (v: V, start: V, side: number) => {
      p.local(v, start.x, start.y, start.z)
      if (give) v.addScaledVector(p.catchVelocity, give)
      v.lerp(
        p.local(idle, 0.355 - pump * 0.17, side * 0.091 - 0.09 - pump * 0.18, h + 0.13 + 0.32 * pump),
        gather,
      )
    }
    settle(p.leftHand, this.left, 1)
    p.leftHand.lerp(
      p.local(idle, 0.49 - 0.508 * unwind, 0.28 + 0.08 * unwind, h + 0.36 - 0.305 * unwind),
      free,
    )
    reachable(p, p.leftHand, 1)
    const hand = p.rightHand
    settle(hand, this.right, -1)
    const arc = Math.sin(Math.PI * load)
    hand.lerp(p.local(idle, -0.446, raised ? -0.429 : -0.59, raised ? 1.765 : 1.4), load)
    hand.x += s * 0.207 * arc
    hand.y -= c * 0.207 * arc
    hand.z += (raised ? 0.16 : 0.035) * arc
    if (remaining <= driveTime + 1e-8) {
      if (!this.driving) {
        this.driving = true
        this.driveStart.copy(hand)
        const height = raised
          ? 1.82 + 0.08 * (shot.height - 1.2)
          : shot.style === 'Skimmer'
            ? 1.16
            : 1.345
        p.local(p.releaseHand, raised ? 0.687 : 0.613, raised ? -0.227 : -0.467, height)
        // Commit once. Changes to the target during the last twelve ticks
        // cannot bend the throw or drag the wrist sideways.
        const release = idle.copy(p.releaseHand)
        release.x += c * 0.095
        release.y += s * 0.095
        aim(shot, policy, release, p.releaseVelocity, driveTime)
      }
      const u = clamp(1 - remaining / driveTime, 0, 1)
      const end = p.releaseHand,
        speed = p.releaseVelocity
      // Hermite drive to one tick before release. Its final tangent is
      // continued for a full tick, giving an exact discrete launch velocity.
      const t = Math.min(1, (u * 12) / 11)
      const duration = driveTime - dt
      hand.lerpVectors(this.driveStart, idle.copy(end).addScaledVector(speed, -dt), smooth(t))
      hand.addScaledVector(speed, duration * t * t * (t - 1))
      const arc = Math.sin(Math.PI * t) ** 2
      hand.x += s * 0.052 * arc
      hand.y -= c * 0.052 * arc
      // Delay the high point until the elbow has led the shoulder turn.
      // A symmetric arch straightens the elbow early, forcing it to fold
      // and straighten a second time during the last 60 ms.
      hand.z += (raised ? 0.91 * t ** 6 : -0.044) * arc
      if (remaining <= 1e-8) hand.copy(end)
    }
    reachable(p, hand, -1)
    const x = (1 - gather) * this.offset.x + gather * (0.03 + 0.065 * free)
    const y = (1 - gather) * this.offset.y + gather * 0.091 * (1 - free)
    const z = (1 - gather) * this.offset.z
    ball.set(x * c - y * s, x * s + y * c, z)
    if (gather === 1) ball.setLength(0.095)
    ball.add(hand)
    if (remaining <= 1e-8) velocity.copy(hand).sub(this.lastHand).divideScalar(dt)
    this.lastHand.copy(hand)
    elbows(p, load)
  }
}
