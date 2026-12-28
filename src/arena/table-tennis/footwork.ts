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
    this.leftFoot.set(dir * 0.06, dir * 0.29, 0).add(pos)
    this.rightFoot.set(-dir * 0.06, -dir * 0.29, 0).add(pos)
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
      const ahead = this.duration * 1.48
      const x = pos.x + velocity.x * ahead + MathUtils.clamp(goal.x - pos.x, -0.144, 0.144)
      const y = pos.y + velocity.y * ahead + MathUtils.clamp(goal.y - pos.y, -0.144, 0.144)
      const leading = dir * (y - (leftFoot.y + rightFoot.y) * 0.5)
      const width = dir * (leftFoot.y - rightFoot.y)
      const left = width > 0.63 ? leading < 0 : leading > 0
      const side = left ? dir : -dir
      const swing = left ? leftFoot : rightFoot
      const support = left ? rightFoot : leftFoot
      const span = MathUtils.clamp((y - support.y) * side + 0.29, 0.385, 0.867)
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
    this.moving.z = 0.048 * Math.sin(Math.PI * u) ** 2
    if (u === 1) {
      this.moving.copy(this.to)
      this.moving = undefined
    }
  }
}
