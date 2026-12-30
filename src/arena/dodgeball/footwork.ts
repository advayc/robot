import { Vector3 as V } from 'three'
import { angle, clamp, dt, smooth } from './math'
import type { Robot } from './physics'

// Feet stay in court coordinates between swings. Simulate at the match tick
// so a replay, a slow frame or an off-screen match sees the same stance.
export class Footwork {
  private from = new V()
  private to = new V()
  private originYaw = 0
  private targetYaw = 0
  private side = 1
  private phase = 1
  private period = 0
  private airborne = false
  private takeoffLift = [0, 0]
  private takeoffPitch = [0, 0]
  private planted = false
  private recovery = false
  private started = false
  private right = new V()
  private left = new V()
  swing = 0
  bob = 0

  private start(p: Robot, side: number, duration: number) {
    this.side = side
    this.phase = 0
    this.period = duration
    this.from.copy(side > 0 ? p.leftFoot : p.rightFoot)
    this.originYaw = side > 0 ? p.leftFootYaw : p.rightFootYaw
    this.targetYaw = this.originYaw
  }

  // Keep both ankle targets reachable by yielding at the knees when a
  // rapid turn leaves the support foot further from its hip than usual.
  support(p: Robot) {
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw)
    const cr = Math.cos(p.roll),
      sr = Math.sin(p.roll)
    for (const side of [-1, 1]) {
      const foot = side < 0 ? p.rightFoot : p.leftFoot
      const yaw = side < 0 ? p.rightFootYaw : p.leftFootYaw
      const pitch = side < 0 ? p.rightFootPitch : p.leftFootPitch
      const y = side * 0.17235 * cr + 0.1971 * sr
      const z = side * 0.17235 * sr - 0.1971 * cr
      const reach = -0.04588 * Math.cos(pitch) + 0.05254 * Math.sin(pitch)
      const ankle = foot.z + 0.04588 * Math.sin(pitch) + 0.05254 * Math.cos(pitch)
      const dx = foot.x + Math.cos(yaw) * reach - p.pelvis.x + s * y
      const dy = foot.y + Math.sin(yaw) * reach - p.pelvis.y - c * y
      // If contact forces a player sideways during a step, keep their
      // weight over the support leg until the other foot catches up.
      const spread = dx * dx + dy * dy
      if (spread > 0.76 ** 2) {
        const shift = 1 - 0.76 / Math.sqrt(spread)
        p.pelvis.x += dx * shift
        p.pelvis.y += dy * shift
      }
      const height = Math.sqrt(0.918 ** 2 - Math.min(0.76 ** 2, spread))
      p.pelvis.z = Math.min(p.pelvis.z, ankle + height - z)
    }
  }

  update(p: Robot, remaining: number) {
    const speed = p.velocity.length()
    const c = Math.cos(p.heading),
      s = Math.sin(p.heading)
    const lateral = p.velocity.y * c - p.velocity.x * s
    const width = 0.19 + 0.06 * p.crouch + Math.min(0.075, Math.abs(lateral) * 0.032)
    const aiming = remaining <= 0.6
    const hold = p.follow > 0.33
    const left = p.local(this.left, 0.05, width, 0)
    const right = p.local(this.right, -0.05, -width, 0)

    if (!this.started) {
      this.started = true
      p.leftFoot.copy(left)
      p.rightFoot.copy(right)
      p.leftFootYaw = p.heading + 0.09
      p.rightFootYaw = p.heading - 0.09
    }
    if (p.pos.z > 0) {
      // Tuck both feet gradually from the actual take-off stance.
      if (!this.airborne) {
        this.takeoffLift[0] = p.rightFoot.z
        this.takeoffLift[1] = p.leftFoot.z
        this.takeoffPitch[0] = p.rightFootPitch
        this.takeoffPitch[1] = p.leftFootPitch
      }
      this.airborne = true
      this.phase = 1
      const tuck = smooth(p.pos.z / 0.48)
      const carry = p.vertical > 0 ? 1 - smooth(p.pos.z / 0.24) : 0
      for (const side of [-1, 1]) {
        const foot = side < 0 ? p.rightFoot : p.leftFoot
        foot.addScaledVector(p.velocity, dt).lerp(side < 0 ? right : left, 0.12)
        foot.z = p.pos.z + 0.1 * tuck + carry * this.takeoffLift[side < 0 ? 0 : 1]
      }
      p.rightFootPitch = 0.24 * tuck + carry * this.takeoffPitch[0]
      p.leftFootPitch = 0.24 * tuck + carry * this.takeoffPitch[1]
      return
    }
    if (this.airborne) {
      this.airborne = false
      p.leftFoot.z = p.rightFoot.z = 0
      p.leftFootPitch = p.rightFootPitch = 0
    }
    if (this.planted && hold && p.follow <= 0.49) {
      // The rear foot comes through after release while the lead shoe
      // stays fixed. Finish the step even if the opponent catches the ball.
      this.start(p, -1, 0.214)
      this.planted = false
      this.recovery = true
    } else if (aiming && !this.planted) {
      // Finish any step already under way, then set the rear foot first.
      // The opposite foot lands before the whipping motion of the arm.
      if (this.phase < 1) this.period = Math.min(this.period, 0.12)
      else {
        this.start(p, -1, 0.14)
        this.planted = true
      }
    } else if (this.phase >= 1 && !hold) {
      if (aiming) {
        if (this.side < 0) this.start(p, 1, 0.18)
      } else {
        this.planted = false
        const dl = left.distanceTo(p.leftFoot) + 0.15 * Math.abs(angle(p.heading + 0.09 - p.leftFootYaw))
        const dr =
          right.distanceTo(p.rightFoot) + 0.15 * Math.abs(angle(p.heading - 0.09 - p.rightFootYaw))
        if (speed > 0.31 || Math.max(dl, dr) > 0.125) {
          const duration = clamp(0.227 - 0.025 * speed - 0.012 * Math.abs(lateral), 0.115, 0.225)
          const side = speed < 1.1 ? (dl > dr ? 1 : -1) : -this.side
          this.start(p, side, duration)
        }
      }
    }
    if (this.phase < 1) {
      if (!aiming)
        this.period = Math.min(
          this.period,
          Math.max(0.115, 0.225 - 0.028 * speed - 0.012 * Math.abs(lateral)),
        )
      const sign = this.side
      const foot = sign < 0 ? p.rightFoot : p.leftFoot
      const home = sign < 0 ? right : left
      if (this.planted && aiming) p.local(home, sign < 0 ? -0.245 : 0.36, sign * width, 0)
      if (this.recovery) p.local(home, 0.186, -width, 0)
      const target = p.heading + (aiming && sign < 0 ? -0.49 : sign * 0.09)
      const weight = 1 - smooth((this.phase - 0.3) / 0.65)
      const lead = (1.46 - this.phase) * this.period
      home.addScaledVector(p.velocity, lead)
      // A trailing foot in a lateral shuffle must land short of the
      // support foot. Leave space for the next push, even during a cut.
      const support = sign < 0 ? p.leftFoot : p.rightFoot
      const gap = sign * (c * (home.y - support.y) - s * (home.x - support.x))
      const space = clamp(0.22 - gap, 0, 0.165)
      home.x -= sign * s * space
      home.y += sign * c * space
      this.to.lerp(home, weight)
      this.targetYaw += angle(target - this.targetYaw) * weight
      this.phase = Math.min(1, this.phase + dt / this.period)
      const u = smooth(this.phase)
      const lift = Math.sin(Math.PI * this.phase) ** 2
      const yaw = this.originYaw + angle(this.targetYaw - this.originYaw) * u
      const pitch = (this.recovery ? 0.48 : 0.22) * lift * Math.cos(Math.PI * this.phase)
      foot.lerpVectors(this.from, this.to, u)
      foot.z = (this.recovery ? 0.157 : 0.064 + 0.019 * speed) * lift
      if (this.phase === 1) {
        foot.z = 0
        this.recovery = false
      }
      if (sign < 0) {
        p.rightFootYaw = yaw
        p.rightFootPitch = pitch
      } else {
        p.leftFootYaw = yaw
        p.leftFootPitch = pitch
      }
    }
    const forward = c * (p.leftFoot.x - p.rightFoot.x) + s * (p.leftFoot.y - p.rightFoot.y)
    this.swing += 0.24 * (clamp(forward * 2, -1, 1) * Math.min(speed, 1) - this.swing)
    this.bob += 0.23 * (0.13 * (p.leftFoot.z + p.rightFoot.z) - this.bob)
  }
}
