import { Vector3 as V } from 'three'
import { ease, type Player } from './game'
import { gravity } from './dynamics'

const up = new V(0, 0, 1)
const angle = (v: number) => Math.atan2(Math.sin(v), Math.cos(v))

class Shoe {
  // Court-space contacts survive a change of heading or a stop.
  at = new V()
  from = new V()
  previous = new V()
  to = new V()
  yaw = 0
  fromYaw = 0
  toYaw = 0
  duration = 0
  elapsed = 0
  heel = 0
  lift = 0
  constructor(readonly side: number) {}
  get swinging() {
    return this.elapsed < this.duration
  }
}

export class Footwork {
  private shoes = [new Shoe(-1), new Shoe(1)]
  private elapsed = 0
  private airborne = false
  private gathering = false
  private previous = 0
  private momentum = new V()

  step(p: Player, dt: number, fresh: boolean) {
    // A body contact can reverse centre velocity in a single simulation
    // tick. Give the hips time to turn while preserving the new root path.
    if (fresh) this.momentum.copy(p.velocity)
    else
      this.momentum.add(
        p.velocity
          .clone()
          .sub(this.momentum)
          .clampLength(0, 17 * dt),
      )
    const speed = this.momentum.length()
    const travel = this.momentum.clone().applyAxisAngle(up, -p.yaw).divideScalar(Math.max(speed, 1))
    const pace = ease(speed / 4)
    const guard = p.guard * (1 - Math.max(p.contest, p.board))
    const drive = Math.max(p.runningGather, p.drive)
    const lateral = Math.abs(travel.y)
    const run = pace * (1 - 0.45 * guard * lateral)
    // Enter the slide with a short braking step and keep the pelvis square
    // as the lead foot opens. At sprint speed allow a full running stride.
    const slide = guard * lateral * (1 - ease((speed - 3.4) / 1.45))
    const chop = p.closeout * ease((2.1 - p.pos.distanceTo(p.goal)) / 1.6)
    const turn = travel.y * (0.28 + 0.63 * pace) * (1 - drive) * (1 - p.lift) * (1 - 0.52 * slide)
    const width = 0.21 + 0.079 * guard - 0.065 * pace * (1 - lateral) + 0.025 * p.bend + 0.034 * slide
    const period = 0.325 - 0.105 * pace - 0.025 * lateral - 0.042 * chop - 0.019 * slide
    const duration = period * (0.81 + 0.4 * run)
    const offset = (side: number) =>
      new V(-0.05 - 0.032 * guard - side * (0.069 + 0.08 * drive), width * side, 0)
        .applyAxisAngle(up, p.yaw + turn)
        .add(p.pos)
    const home = this.shoes.map((shoe) => offset(shoe.side))
    const heading = (s: Shoe) => p.yaw + turn + 0.098 * s.side
    const landed = !fresh && this.airborne && !p.jump
    if (fresh || landed) {
      for (const [i, s] of this.shoes.entries()) {
        s.at.copy(home[i])
        if (landed) s.at.addScaledVector(p.velocity, 0.057)
        s.yaw = heading(s)
        s.heel = s.lift = 0
        s.duration = s.elapsed = 0
      }
      this.elapsed = fresh ? period : 0
      this.previous = p.id % 2
    }
    this.airborne = p.jump > 0
    this.elapsed += dt
    const lastStep = p.runningGather > 0 && p.drive === 0
    const plantLeft = lastStep && !this.gathering && !fresh
    this.gathering = lastStep
    // A shuffle closes the trailing foot before the next push-off. Sprint
    // strides overlap briefly, leaving both shoes in the air.
    if (
      !this.airborne &&
      (p.landing > 0 ? p.landing < 0.18 : p.bend < 0.45 && p.lift < 0.12 && !p.drive)
    ) {
      let index = -1
      let need = 0.121
      for (const [i, s] of this.shoes.entries()) {
        if (plantLeft && i === 1 && !s.swinging) {
          index = 1
          break
        }
        if (lastStep || s.swinging) continue
        const error = s.at.distanceTo(home[i])
        if (this.elapsed < period && (error < 0.32 || this.elapsed < period * 0.73)) continue
        const lead = home[i].clone().addScaledVector(p.velocity, period * 0.5)
        const drift = Math.max(lead.distanceTo(s.at), 0.23 * Math.abs(angle(heading(s) - s.yaw)))
        const score = drift + (i === this.previous ? 0 : 0.018) + 0.08 * s.side * travel.y
        if (score > need) {
          index = i
          need = score
        }
      }
      if (index >= 0) {
        const s = this.shoes[index]
        this.previous = index
        this.elapsed = 0
        s.elapsed = 0
        s.duration = plantLeft ? 0.17 : duration
        s.from.copy(s.at)
        s.fromYaw = s.toYaw = s.yaw
      }
    }

    // Time to the floor follows the simulated vertical motion, even for a
    // contested shot where the palm impulse changes the player's velocity.
    const launchSpeed = Math.sqrt(p.vertical ** 2 + 2 * gravity * p.jump)
    const rise = ease((launchSpeed - p.vertical) / (gravity * 0.2))
    const timeLeft = (launchSpeed + p.vertical) / gravity
    const settle = 1 - ease(timeLeft / 0.2)
    const air = this.airborne ? rise * (1 - settle) : 0
    const lateralAxis = new V(-Math.sin(turn), Math.cos(turn), 0)
    const feet = this.shoes.map((s, i) => {
      const right = i === 0
      s.previous.copy(s.at)
      let swing = 0
      let clearance = 0
      let toe = 0
      let lift = 0
      if (s.swinging && !this.airborne) {
        const tick = dt * (1 + p.bend * 0.9)
        const remaining = Math.max(0, s.duration - s.elapsed - tick)
        const progress = 1 - remaining / s.duration
        const lead =
          lastStep && !right ? Math.min(0.29, 0.43 / Math.max(speed, 1)) : (period - duration / 2) * 0.91
        const goal = home[i].clone().addScaledVector(p.velocity, remaining + lead)
        // Roll off the toe before translating the sole. Finish aiming the
        // step before landing, even if a late change of direction follows.
        const steer = ease((1 - progress - 0.1) / 0.25)
        if (s.elapsed === 0) s.to.copy(goal)
        else s.to.add(goal.sub(s.to).clampLength(0, dt * 6 * steer))
        swing = ease(progress / 0.55)
        s.elapsed += tick
        const stride = ease((progress - 0.07) / 0.84)
        s.at.lerpVectors(s.from, s.to, stride)
        // Unwrap from the previous target. A crossover can turn the body
        // through pi halfway through a step.
        s.toYaw += angle(heading(s) - s.toYaw) * steer
        // Heel rises before the knee comes through. Present the heel for
        // contact, then let the toe fall under the next weight transfer.
        const swingTime = progress + 0.076 * run * Math.sin(Math.PI * progress)
        const arc = Math.sin(Math.PI * swingTime)
        toe = arc * ((0.31 + 0.52 * run) * Math.cos(Math.PI * swingTime) + 0.14 * run) * travel.x
        lift = (0.059 + 0.116 * run) * arc * arc * (1 - 0.36 * Math.max(slide, chop))
        clearance = ease((lift - 0.005) / 0.021)
        const rotation = s.fromYaw + (s.toYaw - s.fromYaw) * stride - s.yaw
        const limit = 15 * dt * clearance
        s.yaw += Math.max(-limit, Math.min(limit, rotation))
      }
      const foot = s.at.clone().sub(p.pos).applyAxisAngle(up, -p.yaw)
      let yaw = angle(s.yaw - p.yaw)
      if (this.airborne) {
        const land = home[i].addScaledVector(p.velocity, 0.057).sub(p.pos).applyAxisAngle(up, -p.yaw)
        yaw += angle(heading(s) - s.yaw) * rise
        const tuck = 0.063 + 0.052 * p.board
        // The shooting foot leads. Both legs trail during ascent, then the
        // toes reach forward on the descent to receive the landing.
        const lead = right ? 1 : 0
        const sweep = ease((launchSpeed - p.vertical) / Math.max(0.1, 1.68 * launchSpeed))
        foot
          .lerp(new V(-0.205 + 0.207 * sweep - s.side * 0.073, s.side * 0.186, 0), rise)
          .lerp(land, settle)
        lift = s.lift * (1 - rise) + (tuck + 0.041 * lead) * air
        toe = s.heel * (1 - rise) + (0.58 - 0.4 * sweep) * air
      } else {
        s.lift = lift
        s.heel = toe
      }
      // Drive the right knee off a left-foot plant. The trailing shin folds
      // back on a dunk while the layup leg follows through toward the glass.
      const running = p.drive * (this.airborne ? 1 - settle : 1)
      if (right) {
        foot.lerp(new V(0.232 - p.dunk * 0.196, -0.176, 0), running)
        lift += running * (0.298 + 0.033 * p.dunk)
        toe += running * (0.04 + 0.26 * p.dunk)
      } else {
        foot.lerp(new V(-0.41 - p.dunk * 0.115, 0.174, 0), running * air)
        lift += running * air * (0.04 + 0.15 * p.dunk)
        toe += running * air * 0.22
      }
      if (swing) {
        const outward = Math.max(0, 0.09 - s.side * lateralAxis.dot(foot)) * swing
        foot.addScaledVector(lateralAxis, outward * s.side)
      }
      // The final extension pivots around the front of the loaded sole.
      const push = 0.28 * ease(p.vertical / 3.3) * (1 - rise) * (right ? 1 - drive : 1)
      toe += push
      // Lowest vertex of the scaled G1 sole under the current pitch.
      foot.z = p.jump + lift + 0.0571 * Math.cos(toe) + (toe > 0 ? 0.2293 : -0.1061) * Math.sin(toe)
      return { foot, yaw, toe, swing, clearance, lift }
    })
    const [right, left] = feet
    // Project the two sole footprints onto the stance axis. The travelling
    // shoe yields to the weight-bearing one, including on a turning closeout.
    const edge = ({ foot, yaw }: typeof left, side: number) => {
      const tilt = side * Math.sin(yaw - turn)
      return side * lateralAxis.dot(foot) + 0.061 * tilt - 0.117 * Math.abs(tilt)
    }
    const gap = edge(left, 1) + edge(right, -1)
    for (const [i, { foot, swing, clearance }] of feet.entries()) {
      if (!swing || (p.drive && i === 0)) continue
      const s = this.shoes[i]
      if (gap < 0.138) {
        const delta = Math.min(0.4, 0.138 - gap)
        foot.addScaledVector(
          lateralAxis,
          (s.side * delta * swing) / Math.max(0.7, left.swing + right.swing),
        )
      }
      // Bound a late redirection from a collision, and keep the actual
      // touchdown location for the next support phase.
      s.at.copy(foot).setZ(0).applyAxisAngle(up, p.yaw).add(p.pos)
      s.at
        .sub(s.previous)
        .clampLength(0, dt * 11.5 * clearance)
        .add(s.previous)
      const height = foot.z
      foot.copy(s.at).sub(p.pos).applyAxisAngle(up, -p.yaw).setZ(height)
    }
    // The heel and toe sit at different distances from the ankle. During
    // weight transfer rotate around whichever edge touches the floor.
    for (const { foot, yaw, toe, lift } of feet) {
      const pivot = toe > 0 ? 0.2293 : -0.1061
      const shift =
        (pivot * (1 - Math.cos(toe)) + 0.0571 * Math.sin(toe)) *
        (1 - ease((p.jump + lift - 0.005) / 0.035))
      foot.x += shift * Math.cos(yaw)
      foot.y += shift * Math.sin(yaw)
    }
    const gait = Math.tanh((feet[0].foot.x - feet[1].foot.x - 0.138) * 1.4) * pace * (1 - air)
    return { feet, pace, gait, guard, turn, travel }
  }
}
