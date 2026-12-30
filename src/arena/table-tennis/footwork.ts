import { MathUtils, Vector3 as V } from 'three'
import { dt } from './flight'

// Solve each shuffle on the match clock so the support foot and the
// landing frame remain the same in live play, slow motion and replay.
export class Shuffle {
  readonly leftFoot = new V()
  readonly rightFoot = new V()
  readonly leftFootYaw: number
  readonly rightFootYaw: number
  private from = new V()
  private to = new V()
  private moving?: V
  private duration = 0
  private elapsed = 0

  constructor(
    private dir: number,
    pos: V,
  ) {
    const yaw = dir > 0 ? 0 : Math.PI
    this.leftFootYaw = yaw + 0.14
    this.rightFootYaw = yaw - 0.18
    this.leftFoot.set(dir * 0.06, dir * 0.251, 0).add(pos)
    this.rightFoot.set(-dir * 0.06, -dir * 0.251, 0).add(pos)
  }

  step(pos: V, velocity: V, goal: V, timeToContact: number, stagger: number) {
    const { leftFoot, rightFoot, dir } = this
    if (!this.moving) {
      // Reserve a planted interval for the stroke. On a wide return, move
      // the outside foot first and let the trailing foot recover the width.
      if (timeToContact < 0.101 && timeToContact > -0.013) return
      this.duration = Math.min(
        0.137 - 0.014 * velocity.length(),
        timeToContact > 0 ? timeToContact - 0.012 : Infinity,
      )
      // Forecast to the middle of support, allowing the player to brake.
      // Adding an entire step of velocity to an already-near target made
      // the outside foot overshoot, then snap back to its original spot.
      const ahead = this.duration * 1.42
      const lead = (v: number, gap: number) => {
        const coast = v * Math.min(ahead, Math.abs(v) / (2 * 8.7))
        const adjust = MathUtils.clamp(gap - coast, -0.154, 0.154)
        return coast + adjust
      }
      const x = pos.x + lead(velocity.x, goal.x - pos.x)
      const y = pos.y + lead(velocity.y, goal.y - pos.y)
      const leading = dir * (y - (leftFoot.y + rightFoot.y) * 0.5)
      const width = dir * (leftFoot.y - rightFoot.y)
      const left = width > 0.565 ? leading < 0 : leading > 0
      const side = left ? dir : -dir
      const swing = left ? leftFoot : rightFoot
      const support = left ? rightFoot : leftFoot
      const span = MathUtils.clamp((y - support.y) * side + 0.251, 0.385, 0.719)
      this.to.set(x + side * stagger, support.y + span * side, 0)
      if (swing.distanceTo(this.to) < 0.136) return
      this.to
        .sub(swing)
        .clampLength(0, 3.68 * this.duration)
        .add(swing)
      this.from.copy(swing)
      this.moving = swing
      this.elapsed = 0
    }
    const u = Math.min(1, (this.elapsed += dt) / this.duration)
    this.moving.lerpVectors(this.from, this.to, u * u * (3 - 2 * u))
    const length = this.to.distanceTo(this.from)
    this.moving.z = (0.018 + 0.058 * length) * Math.sin(Math.PI * u) ** 2
    if (u === 1) {
      this.moving.copy(this.to)
      this.moving = undefined
    }
  }
}
