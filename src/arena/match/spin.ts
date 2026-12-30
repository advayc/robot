import { Quaternion, Vector3 as V } from 'three'
import type { Point } from './contract'

// Angular part of the impact model. The match controllers own the linear
// impulse. The ball's markings must not depend on how often a view redraws.
export class BallSpin {
  readonly rotation = new Quaternion()
  readonly omega = new V()
  private readonly delta = new Quaternion()
  private readonly axis = new V()

  // I = k m r². Approximate the inflated balls as shells and foam as solid.
  constructor(
    private readonly radius: number,
    private readonly k = 2 / 3,
  ) {}

  // Unit normal points from the contact into the ball. The tangential slip
  // includes the pre-impact surface speed at -r*n. Limit the change by
  // friction and by the impulse required to bring the patch to rest.
  strike(normal: V, relative: V, normalImpulsePerMass: number, friction: number) {
    const slip = this.axis.crossVectors(this.omega, normal).multiplyScalar(this.radius).add(relative)
    slip.addScaledVector(normal, -normal.dot(slip))
    const speed = slip.length()
    if (speed < 1e-9) return
    const change = Math.min(speed / (1 + this.k), (friction * normalImpulsePerMass) / this.k)
    this.omega.addScaledVector(slip.cross(normal), change / (this.radius * speed))
  }

  ground(velocity: Point, rebound: number) {
    // The retained horizontal speed after a sliding bounce is set by the
    // court material. At rolling contact, enforce zero velocity at the base.
    const rolling = this.axis.set(-velocity.y / this.radius, velocity.x / this.radius, 0)
    if (rebound <= 0.18) this.omega.copy(rolling)
    else
      this.omega.lerp(
        rolling,
        Math.min(1, (0.45 * rebound) / (this.radius * Math.max(1e-6, this.omega.distanceTo(rolling)))),
      )
  }

  step(dt: number) {
    const speed = this.omega.length()
    if (!speed) return
    const axis = this.axis.copy(this.omega).divideScalar(speed)
    this.rotation.premultiply(this.delta.setFromAxisAngle(axis, dt * speed)).normalize()
  }
}
