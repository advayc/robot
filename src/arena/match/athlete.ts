import { Group, Quaternion, Vector3 as V } from 'three'
import { addVisor } from '../humanoid/gym'
import { dressAthlete } from '../humanoid/uniform'
import type { AthletePose, Point, Side } from './contract'
import { armMounts, chain, frame, pitch, unit, yaw } from './ik'

const scale = 1.48
const X = new V(1, 0, 0)
const roll = (a: number) => new Quaternion().setFromAxisAngle(X, a)
const vec = (p: Point) => new V(p.x, p.y, p.z)
const sides = ['right', 'left'] as const

// Keep the support foot planted in court coordinates until the other foot
// lands. A change of direction shortens the next step, including lateral cuts.
class Steps {
  private feet = [new V(), new V()]
  private from = new V()
  private to = new V()
  private centre = new V()
  private swing = 0
  private duration = 0
  private elapsed = 0
  private last = -1
  targets(p: AthletePose, time: number, base: Quaternion) {
    const dt = time - this.last
    this.last = time
    const pos = vec(p.pos)
    const travel = pos.clone().sub(this.centre).setZ(0)
    this.centre.copy(pos)
    const home = [-1, 1].map((side) =>
      new V(-side * 0.05, side * (0.19 + 0.09 * p.crouch), 0).applyQuaternion(base).add(pos),
    )
    if (p.rightFoot && p.leftFoot) return [vec(p.rightFoot), vec(p.leftFoot)]
    if (dt < 0 || dt > 0.2 || travel.length() > 0.9 || p.pos.z > 0.001) {
      this.duration = 0
      this.feet = home
    } else if (dt > 0) {
      const velocity = travel.divideScalar(dt).clampLength(0, 6)
      const speed = velocity.length()
      if (!this.duration) {
        const error = this.feet.map((foot, i) => foot.distanceTo(home[i]))
        this.swing = error[0] > error[1] ? 0 : 1
        if (error[this.swing] > 0.13 || speed > 0.35) {
          this.elapsed = 0
          this.duration = Math.max(0.105, 0.23 - 0.025 * speed)
          this.from.copy(this.feet[this.swing])
          this.to.copy(home[this.swing]).addScaledVector(velocity, 1.25 * this.duration)
        }
      }
      if (this.duration) {
        const u = Math.min(1, (this.elapsed += dt) / this.duration)
        const foot = this.feet[this.swing]
        foot.lerpVectors(this.from, this.to, u * u * (3 - 2 * u))
        foot.z += Math.sin(u * Math.PI) * (0.05 + 0.023 * speed)
        if (u === 1) this.duration = 0
      }
    }
    return [p.rightFoot ? vec(p.rightFoot) : this.feet[0], p.leftFoot ? vec(p.leftFoot) : this.feet[1]]
  }
}

export class MatchAthlete {
  readonly group = new Group()
  readonly links = new Map<string, Group>()
  private steps = new Steps()
  constructor(parts: Map<string, Group>, team: Side, number: number) {
    for (const [name, part] of parts) {
      const link = part.clone(true)
      link.scale.setScalar(scale)
      this.links.set(name, link)
      this.group.add(link)
    }
    dressAthlete(this.links, 'badminton', team, number)
    addVisor(this.links.get('torso_link')!)
  }
  palm(side: 'right' | 'left') {
    const wrist = this.links.get(side + '_wrist_yaw_link')!
    return new V(0.14, 0, 0).applyQuaternion(wrist.quaternion).add(wrist.position)
  }
  private place(name: string, pos: V, q: Quaternion) {
    const link = this.links.get(name)!
    link.position.copy(pos)
    link.quaternion.copy(q)
  }
  pose(p: AthletePose, time: number) {
    this.group.visible = !p.out
    if (p.out) return
    const heading = yaw(p.yaw)
    const base =
      p.pelvis && p.leftFoot && p.rightFoot ? heading.clone().multiply(roll(p.roll ?? 0)) : heading
    const spine = heading
      .clone()
      .multiply(roll(p.roll ?? 0))
      .multiply(pitch(p.lean ?? 0))
    const hip = p.pelvis ? vec(p.pelvis) : vec(p.pos).add(new V(0, 0, 1.1 - 0.32 * p.crouch))
    const feet = this.steps.targets(p, time, base)
    const waist = new V(-0.006, 0, 0.055).applyQuaternion(base).add(hip)
    this.place('pelvis', hip, base)
    this.place('waist_yaw_link', hip, spine)
    this.place('waist_roll_link', waist, spine)
    this.place('torso_link', waist, spine)
    for (const [i, side] of sides.entries()) {
      const s = i === 0 ? -1 : 1
      const put = (name: string, pos: V, q: Quaternion) => this.place(side + '_' + name + '_link', pos, q)
      const offset = (x: number, y: number, z: number, q: Quaternion) =>
        new V(x, s * y, z).multiplyScalar(scale).applyQuaternion(q)
      const socket = offset(0, 0.06445, -0.1027, base).add(hip)
      const root = offset(0, 0.052, -0.03047, base).add(socket)
      const shoe = base.clone().multiply(yaw(s * 0.09))
      const goal = offset(-0.031, 0, 0.0355, shoe).add(feet[i])
      const [knee, ankle] = chain(root, goal, offset(1, 0.14, 0, base), 0.306 * scale, 0.31757 * scale)
      const thigh = root.clone().sub(knee).normalize(),
        shin = knee.clone().sub(ankle).normalize()
      const hinge = unit(thigh, shin)
      const thighQ = frame(unit(hinge, thigh), hinge, thigh).multiply(pitch(-0.1749))
      put('hip_pitch', socket, base)
      put('hip_roll', root, thighQ)
      put('hip_yaw', offset(0.025, 0.00215, -0.12412, thighQ).add(root), thighQ)
      put('knee', knee, frame(unit(hinge, shin), hinge, shin))
      put('ankle_pitch', offset(0, 0, 0.01756, shoe).add(ankle), shoe)
      put('ankle_roll', ankle, shoe)

      const hub = offset(0.004, 0.10021, 0.24778, spine).add(waist)
      const shoulder = offset(0, 0.0404, -0.00285, spine).add(hub)
      const hand = i ? p.leftHand : p.rightHand
      const target = hand ? vec(hand) : offset(0.22, 0.085, -0.29, spine).add(shoulder)
      // The wrist pivots behind the palm. Face the fingers along the reach
      // vector, then solve the two rigid links to that offset pivot.
      const fingers = target.clone().sub(shoulder).normalize()
      const wrist = target.addScaledVector(fingers, -0.14)
      const pole = unit(new V(0, 1, 0).applyQuaternion(spine), fingers).add(offset(0, 0.29, 0, spine))
      const [elbow, tip] = chain(shoulder, wrist, pole, 0.1845 * scale, 0.18428 * scale)
      const upper = shoulder.clone().sub(elbow).normalize(),
        fore = tip.clone().sub(elbow).normalize()
      const bend = unit(upper, fore)
      const upperQ = frame(unit(bend, upper), bend, upper).multiply(armMounts[i].upper)
      const lowerQ = frame(fore, bend, unit(fore, bend)).multiply(armMounts[i].lower)
      put('shoulder_pitch', hub, spine.clone().multiply(roll(s * 0.279)))
      put('shoulder_roll', shoulder, upperQ)
      put('shoulder_yaw', offset(0, 0.00624, -0.1032, upperQ).add(shoulder), upperQ)
      put('elbow', elbow, lowerQ)
      const pivot = offset(0.1, 0.001888, -0.01, lowerQ).add(elbow)
      put('wrist_roll', pivot, lowerQ)
      put('wrist_pitch', offset(0.038, 0, 0, lowerQ).add(pivot), lowerQ)
      put(
        'wrist_yaw',
        tip,
        new Quaternion().setFromUnitVectors(X.clone().applyQuaternion(lowerQ), fingers).multiply(lowerQ),
      )
    }
  }
}
