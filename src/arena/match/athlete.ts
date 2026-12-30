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

export class MatchAthlete {
  readonly group = new Group()
  readonly links = new Map<string, Group>()
  private arms = [new ArmBend(), new ArmBend()]
  private grip = sides.map(() => ({ time: -1, twist: 0, position: new V() }))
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
      const footRoll = i ? p.leftFootRoll : p.rightFootRoll
      const shoe =
        footYaw === undefined
          ? (footRoll === undefined ? base.clone() : heading.clone().multiply(roll(footRoll))).multiply(
              yaw(s * 0.09),
            )
          : yaw(footYaw).multiply(roll(footRoll ?? 0))
      if (footPitch) shoe.multiply(pitch(footPitch))
      // The sport controls footfalls on its physics clock. A pose without
      // boot targets gets a stationary guard, independent of render history.
      const sole = i ? p.leftFoot : p.rightFoot
      const foot = sole
        ? vec(sole)
        : new V(-s * 0.05, s * (0.19 + 0.09 * p.crouch), 0).applyQuaternion(base).add(vec(p.pos))
      const goal = offset(-0.031, 0, 0.0355, shoe).add(foot)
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
        this.grip[i].time = -1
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
      const last = this.grip[i]
      const dt = time - last.time
      const continuous = dt >= 0 && dt <= 0.15 && shoulder.distanceToSquared(last.position) < 0.45 ** 2
      const limit = continuous ? { twist: last.twist, change: 16 * dt } : undefined
      const arm = solveGrip(shoulder, pivot, guide, scale, s, palm, limit)
      last.position.copy(shoulder)
      last.time = time
      last.twist = arm.twist
      placeArm(put, mount, arm, scale, s, palm)
    }
  }
}
