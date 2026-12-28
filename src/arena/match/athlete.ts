import { Group, Quaternion, Vector3 as V } from 'three'
import { addVisor } from '../humanoid/gym'
import { dressAthlete } from '../humanoid/uniform'
import type { AthletePose, Point, Side } from './contract'
import {
  ArmBend,
  chain,
  frame,
  palmLength,
  pitch,
  placeArm,
  shoulderMount,
  solveArm,
  solveGrip,
  unit,
  yaw,
} from './ik'

const scale = 1.48
const X = new V(1, 0, 0)
const roll = (a: number) => new Quaternion().setFromAxisAngle(X, a)
const vec = (p: Point) => new V(p.x, p.y, p.z)
const sides = ['right', 'left'] as const
type WristTarget = { position?: V; rotation: Quaternion; weight?: number }
type WristTargets = Partial<Record<'left' | 'right', WristTarget>>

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
  private airborne = false
  targets(p: AthletePose, time: number, base: Quaternion) {
    if (p.rightFoot && p.leftFoot) return [vec(p.rightFoot), vec(p.leftFoot)]
    const dt = time - this.last
    this.last = time
    const pos = vec(p.pos)
    const lift = p.pos.z - this.centre.z
    const travel = pos.clone().sub(this.centre).setZ(0)
    this.centre.copy(pos)
    const home = [-1, 1].map((side) =>
      new V(-side * 0.05, side * (0.19 + 0.09 * p.crouch), 0).applyQuaternion(base).add(pos),
    )
    if (dt < 0 || dt > 0.2 || travel.length() > 0.9) {
      this.duration = 0
      this.feet = home
    } else if (dt > 0 && (p.pos.z > 0 || this.airborne)) {
      // Carry the takeoff stance into the jump instead of snapping both
      // feet under the hips on the first airborne frame.
      this.duration = 0
      const tuck = Math.min(1, p.pos.z / 0.4)
      this.feet.forEach((foot, i) => {
        home[i].add(new V(-0.18 * tuck, 0, 0.1 * tuck).applyQuaternion(base))
        foot.z += lift
        foot.add(travel).lerp(home[i], 1 - Math.exp(-14 * dt))
        if (lift < 0) foot.z = Math.min(foot.z, p.pos.z * 1.6)
      })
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
    this.airborne = p.pos.z > 0
    return [p.rightFoot ? vec(p.rightFoot) : this.feet[0], p.leftFoot ? vec(p.leftFoot) : this.feet[1]]
  }
}

export class MatchAthlete {
  readonly group = new Group()
  readonly links = new Map<string, Group>()
  private steps = new Steps()
  private arms = [new ArmBend(), new ArmBend()]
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
    return new V(palmLength, 0, 0).applyQuaternion(wrist.quaternion).add(wrist.position)
  }
  private place(name: string, pos: V, q: Quaternion) {
    const link = this.links.get(name)!
    link.position.copy(pos)
    link.quaternion.copy(q)
  }
  pose(p: AthletePose, time: number, wrists?: WristTargets) {
    this.group.visible = !p.out
    if (p.out) return
    const heading = yaw(p.yaw)
    const base =
      p.pelvis && p.leftFoot && p.rightFoot ? heading.clone().multiply(roll(p.roll ?? 0)) : heading
    const spine = yaw(p.torsoYaw ?? p.yaw)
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
      const footYaw = i ? p.leftFootYaw : p.rightFootYaw
      const footPitch = i ? p.leftFootPitch : p.rightFootPitch
      const shoe = footYaw === undefined ? base.clone().multiply(yaw(s * 0.09)) : yaw(footYaw)
      if (footPitch) shoe.multiply(pitch(footPitch))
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

      const mount = shoulderMount(waist, spine, scale, s)
      const { shoulder } = mount
      const hand = i ? p.leftHand : p.rightHand
      const hint = i ? p.leftElbow : p.rightElbow
      const wrist = wrists?.[side]
      const target =
        wrist?.position ?? (hand ? vec(hand) : offset(0.22, 0.085, -0.29, spine).add(shoulder))
      const reach = target.clone().sub(shoulder)
      const pole = hint
        ? vec(hint).sub(shoulder)
        : unit(new V(0, 1, 0).applyQuaternion(spine), reach).add(offset(0, 0.29, 0, spine))
      const guide = this.arms[i].guide(shoulder, reach, pole, time, !!hint)
      if (!wrist) {
        placeArm(put, mount, solveArm(shoulder, target, guide, scale, s), scale, s)
        continue
      }
      let pivot = wrist.position
      let palm = wrist.rotation
      if (!pivot) {
        // The serve specifies a virtual palm along the reach. Fade from
        // that pivot back to the free-hand solution as the toss leaves.
        const free = solveArm(shoulder, target, guide, scale, s)
        const rotation = free.lowerQ.multiply(pitch(free.flex))
        const fingers = X.clone()
          .applyQuaternion(rotation)
          .lerp(reach.normalize(), wrist.weight ?? 1)
        pivot = target.clone().addScaledVector(fingers, -palmLength)
        palm = rotation.slerp(wrist.rotation, wrist.weight ?? 1)
      }
      placeArm(put, mount, solveGrip(shoulder, pivot, guide, scale, s, palm), scale, s, palm)
    }
  }
}
