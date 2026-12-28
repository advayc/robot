import type { AthletePose, Point, Side } from '../match/contract'
import { clamp, dt, facing, gravity, point, radius } from './flight'
import { Footwork, mix, ramp } from './footwork'

export type Stroke = 'Serve' | 'Receive' | 'Set' | 'Spike' | 'Dig' | 'Block'
export type Action = { kind: Stroke; at: number; target: Point }

function blend(a: Point, b: Point, t: number) {
  return point(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t))
}

const jumpHeight: Record<Stroke, number> = {
  Serve: 0.52,
  Spike: 0.66,
  Block: 0.55,
  Receive: 0,
  Set: 0,
  Dig: 0,
}
const handRadius = 0.048
// Keep the palm inside the actual G1 arm chain, including the wrist offset.
const arm = (0.1845 + 0.18428) * 1.48 + 0.14 - 0.001

export class Athlete implements AthletePose {
  pos = point()
  leftHand = point()
  rightHand = point()
  yaw: number
  crouch = 0.25
  lean = 0
  roll = 0
  vx = 0
  vy = 0
  aim = point()
  reactAt = 0
  action: Action | null = null
  private jump = { apex: -1, height: 0, attack: false }
  private feet = new Footwork()
  readonly leftFoot = this.feet.left.at
  readonly rightFoot = this.feet.right.at
  get leftFootYaw() {
    return this.feet.left.yaw
  }
  get rightFootYaw() {
    return this.feet.right.yaw
  }
  get leftFootPitch() {
    return this.feet.left.pitch
  }
  get rightFootPitch() {
    return this.feet.right.pitch
  }
  private lastYaw = 0
  private posed = false

  constructor(
    readonly team: Side,
    readonly id: number,
  ) {
    this.yaw = team === 0 ? 0 : Math.PI
  }

  run(x: number, y: number, reactAt = 0) {
    this.aim = point(-facing(this.team) * clamp(-facing(this.team) * x, 0.46, 7.95), clamp(y, -4.3, 4.3))
    this.reactAt = reactAt
  }

  prepare(kind: Stroke, target: Point, at: number, now: number) {
    const f = facing(this.team)
    const drive = kind === 'Serve' || kind === 'Spike'
    // Finish slightly behind the ball. Overarm swings land above the right shoulder.
    const reach = kind === 'Dig' ? 0.44 : kind === 'Receive' ? 0.47 : kind === 'Set' ? 0.3 : 0.32
    this.run(target.x - f * reach, target.y + (drive ? f * 0.21 : 0), now + (kind === 'Dig' ? 0.135 : 0))
    this.action = { kind, target, at }
    const height = jumpHeight[kind]
    if (height) this.jump = { apex: at, height, attack: drive }
  }

  move(now: number) {
    const dx = this.aim.x - this.pos.x
    const dy = this.aim.y - this.pos.y
    const distance = Math.hypot(dx, dy)
    const accel = 13.5
    const speed = now < this.reactAt ? 0 : Math.min(5.5, Math.sqrt(2 * accel * distance), distance * 10)
    const dvx = (dx * speed) / (distance || 1) - this.vx
    const dvy = (dy * speed) / (distance || 1) - this.vy
    const change = Math.min(1, (accel * dt) / (Math.hypot(dvx, dvy) || 1))
    const j = now - this.jump.apex
    this.pos.z = Math.max(0, this.jump.height - (gravity * j * j) / 2)
    if (this.pos.z === 0) {
      this.vx += dvx * change
      this.vy += dvy * change
    }
    this.pos.x += this.vx * dt
    this.pos.y += this.vy * dt
    this.pos.x = -facing(this.team) * clamp(-facing(this.team) * this.pos.x, 0.38, 8.2)
    this.pos.y = clamp(this.pos.y, -4.45, 4.45)
  }

  // Resolve stance overlap without pushing an airborne attacker off its jump.
  separate(teammate: Athlete) {
    const dx = teammate.pos.x - this.pos.x
    const dy = teammate.pos.y - this.pos.y
    if (Math.abs(dx) >= 0.68 || Math.abs(dy) >= 0.68) return
    const d = Math.hypot(dx, dy)
    if (d >= 0.68 || !d) return
    const shift = (0.68 - d) / d
    const weight = this.pos.z > 0 ? 0 : teammate.pos.z > 0 ? 1 : 0.5
    this.pos.x -= dx * shift * weight
    this.pos.y -= dy * shift * weight
    teammate.pos.x += dx * shift * (1 - weight)
    teammate.pos.y += dy * shift * (1 - weight)
  }

  private local(x: number, y: number, z: number) {
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    return point(
      this.pos.x + c * x - s * y,
      this.pos.y + s * x + c * y,
      this.pos.z + z - 0.32 * this.crouch,
    )
  }

  shoulder(side: number) {
    // Same mount as MatchAthlete, transformed by torso pitch, roll and yaw.
    const width = 1.48 * (0.10021 + 0.0404) * side
    const height = 1.48 * (0.24778 - 0.00285)
    const forward = 1.48 * 0.004
    const z = height * Math.cos(this.lean) - forward * Math.sin(this.lean)
    return this.local(
      -0.006 + forward * Math.cos(this.lean) + height * Math.sin(this.lean),
      width * Math.cos(this.roll) - z * Math.sin(this.roll),
      1.155 + z * Math.cos(this.roll) + width * Math.sin(this.roll),
    )
  }

  private reach(side: number, goal: Point) {
    const origin = this.shoulder(side)
    const length = Math.hypot(origin.x - goal.x, origin.y - goal.y, origin.z - goal.z)
    return length <= arm ? goal : blend(origin, goal, arm / length)
  }

  pose(now: number, ball: Point, holding: boolean) {
    const f = facing(this.team)
    const speed = Math.hypot(this.vx, this.vy)
    const a = this.action
    const time = a ? now - a.at : 10
    const passing = a?.kind === 'Dig' || a?.kind === 'Receive'
    const drive = a?.kind === 'Spike' || a?.kind === 'Serve'
    const block = a?.kind === 'Block'
    const ready = ramp((time + 0.37) / 0.29) * ramp((0.34 - time) / 0.25)
    const half = Math.sqrt((2 * this.jump.height) / gravity)
    const land = Math.abs(now - this.jump.apex) - half
    const direction = Math.atan2(f * (ball.y - this.pos.y), Math.max(0.6, f * (ball.x - this.pos.x)))
    const turn = clamp(direction, -1.3, 1.3) * (1 - ready * (passing ? 0.45 : 1))
    this.lastYaw += clamp(turn - this.lastYaw, -8 * dt, 8 * dt)
    this.yaw = (f === 1 ? 0 : Math.PI) + this.lastYaw
    const stance = 0.18 + (0.11 * Math.min(speed, 2)) / 2 + 0.19 * ramp((speed - 3) / 2.5)
    const grounded = mix(stance, passing ? (a?.kind === 'Dig' ? 1 : 0.8) : 0.36, ready)
    // Match pelvis speed on either side of the ballistic arc. The knees
    // finish extending at liftoff and absorb the landing over the next 130 ms.
    const compression = 0.72
    this.crouch = a ? grounded : Math.max(grounded, this.crouch - 0.045)
    if (half && land < 0.34) {
      const bendTime = (2 * compression * 0.32) / (gravity * half)
      const bend = 1 - clamp(land / bendTime, 0, 1)
      this.crouch = mix(compression * (1 - bend * bend), grounded, ramp((land - bendTime) / 0.18))
    }
    const untilLift = half && now <= this.jump.apex + half + dt ? this.jump.apex - half - now : Infinity
    this.feet.update(this, untilLift, half, this.jump.attack)
    this.lean = mix(0.12 + 0.02 * speed, passing ? 0.49 : drive ? 0.22 * Math.sin(9 * time) : 0.02, ready)
    this.roll =
      passing && a ? -0.32 * ready * clamp(f * (a.target.y - this.pos.y), -1, 1) : -0.024 * f * this.vy
    for (const side of [1, -1]) {
      const swing = side * 0.2 * this.feet.counter
      let hand = this.local(0.36 + swing, 0.27 * side, 1.04 + 0.065 * Math.cos(now * 5 + this.id))
      if (holding && side === 1) {
        hand = point(ball.x, ball.y, ball.z - 0.13)
      } else if (side === 1 && a?.kind === 'Serve' && time < -0.28) {
        const release = this.local(0.41, 0.16, 1.34 - 0.13 + 0.32 * 0.18)
        hand = blend(release, this.local(0.46, 0.27, 1.91), ramp((time + 0.79) / 0.44))
      } else if (a && time >= -0.58 && time < 0.4) {
        const p = a.target
        const recover = ramp((0.4 - time) / 0.23)
        if (drive) {
          const up = ramp((time + 0.58) / 0.3)
          if (side === -1) {
            // Two Hermite segments share an impact tangent. Never pause
            // at the ball before sweeping across the body on the descent.
            const cock = this.local(-0.31, -0.44, 1.9)
            const strike = point(p.x - f * 0.135, p.y, p.z - 0.01)
            const finish = this.local(0.53, 0.08, 1.32)
            const u = clamp(time < 0 ? 1 + time / 0.18 : time / 0.23, 0, 1)
            const wrist = time < 0 ? blend(cock, strike, ramp(u)) : blend(strike, finish, ramp(u))
            const tangent = time < 0 ? -0.18 * u * u * (1 - u) : 0.23 * u * (1 - u) ** 2
            wrist.x += f * 6.6 * tangent
            wrist.z -= 1.8 * tangent
            hand = blend(hand, wrist, up * recover)
          } else {
            const pull = ramp((time + 0.18) / 0.24)
            hand = blend(hand, this.local(0.46 - 0.25 * pull, 0.27, 1.91 - 0.95 * pull), up * recover)
          }
        } else if (block) {
          hand = blend(hand, point(p.x, p.y + side * f * 0.135, p.z), ready)
        } else {
          const spread = passing ? 0.064 : 0.088
          const lift = passing ? 0.13 : 0.11
          const follow = 0.24 * clamp(time / 0.16, -1, 1)
          // The forearm platform stays in front of the torso. A late
          // defender cannot reach through its own legs to rescue a shot.
          const x = this.pos.x + f * Math.max(0.18, f * (p.x - this.pos.x) - 0.016)
          hand = blend(hand, point(x, p.y + side * f * spread, p.z - lift + follow), ready)
        }
      }
      // Interrupting a dig or converting a block to coverage must not
      // teleport the arms back to guard. Cap the commanded hand speed.
      const previous = side === 1 ? this.leftHand : this.rightHand
      if (this.posed) {
        const d = Math.hypot(hand.x - previous.x, hand.y - previous.y, hand.z - previous.z)
        if (d > 12 * dt) hand = blend(previous, hand, (12 * dt) / d)
      }
      if (side === 1) this.leftHand = this.reach(side, hand)
      else this.rightHand = this.reach(side, hand)
    }
    this.posed = true
    if (time > 0.4) this.action = null
  }
}

// Timed swings and passes are tested at the instant the platform closes.
export function atPalm(ball: Point, palm: Point) {
  return (
    (ball.x - palm.x) ** 2 + (ball.y - palm.y) ** 2 + (ball.z - palm.z) ** 2 <= (radius + handRadius) ** 2
  )
}

// First impact on the swept segment. A result above one is a miss this tick.
export function contactFraction(before: Point, after: Point, palm: Point) {
  const x = after.x - before.x,
    y = after.y - before.y,
    z = after.z - before.z
  const a = palm.x - before.x,
    b = palm.y - before.y,
    c = palm.z - before.z
  const length2 = x * x + y * y + z * z
  const dot = x * a + y * b + z * c
  const gap2 = a * a + b * b + c * c - (radius + handRadius) ** 2
  if (gap2 <= 0) return 0
  const discriminant = dot * dot - length2 * gap2
  if (discriminant < 0 || dot <= 0) return Infinity
  return (dot - Math.sqrt(discriminant)) / length2
}
