import * as T from 'three'
import { clamp, ease, type Player } from './game'

const V = T.Vector3,
  up = new V(0, 0, 1),
  Y = new V(0, 1, 0)
const scale = 1.61
const unit = (x: T.Vector3, y: T.Vector3) => new V().crossVectors(x, y).normalize()
const pitch = (a: number) => new T.Quaternion().setFromAxisAngle(Y, a)
const yaw = (a: number) => new T.Quaternion().setFromAxisAngle(up, a)
function frame(x: T.Vector3, y: T.Vector3, z: T.Vector3) {
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z))
}

// Analytic two-bone solve. Clamp unreachable requests at full extension,
// preserving the original link lengths even at the top of the jump.
export function chain(root: T.Vector3, end: T.Vector3, pole: T.Vector3, a: number, b: number) {
  const axis = end.clone().sub(root).normalize()
  const dist = Math.max(Math.abs(a - b) + 0.001, Math.min(a + b - 0.0003, root.distanceTo(end)))
  const along = (a * a - b * b + dist * dist) / (2 * dist)
  const perp = pole.clone().addScaledVector(axis, -axis.dot(pole))
  if (perp.lengthSq() < 1e-8) perp.crossVectors(axis, Math.abs(axis.z) < 0.9 ? up : Y)
  perp.normalize()
  const joint = root
    .clone()
    .addScaledVector(axis, along)
    .addScaledVector(perp, Math.sqrt(Math.max(0, a * a - along * along)))
  return [joint, root.clone().addScaledVector(axis, dist)]
}

// The mesh has local +X along the fingers and local +Y into the right palm.
// Measure the ball centre in this frame, then solve back to the wrist pivot.
function handPose(fingers: T.Vector3, inward: T.Vector3, side = -1) {
  fingers.normalize()
  inward.addScaledVector(fingers, -fingers.dot(inward)).normalize().multiplyScalar(-side)
  return frame(fingers, inward, unit(fingers, inward))
}
const grips = [-1, 1].map((side) =>
  handPose(new V(0.92, -0.29 * side, -0.25), new V(0.16, -0.87 * side, 0.47), side),
)
const over = handPose(new V(1, 0.16, -0.26), new V(0.1, 0.08, -1))
const pocket = handPose(new V(0.46, 0.84, 0.2), new V(0.34, -0.05, 1))
const set = handPose(new V(-0.53, 0.13, 0.87), new V(0.84, 0.11, 0.52))
const push = handPose(new V(-0.08, 0.04, 1), new V(1, 0.04, 0.08))
const finish = handPose(new V(0.84, 0, -0.55), new V(-0.52, 0, -0.86))
const dunk = handPose(new V(0.4, 0.25, 0.9), new V(0.85, 0.33, -0.43))
const guide = handPose(new V(0.35, 0.11, 1), new V(-0.1, -1, 0.07), 1)
const tucked = [-1, 1].map((side) => handPose(new V(0.13, -0.07 * side, 1), new V(0, -side, -0.07), side))
// The castings are slightly offset from the axes of the analytical links.
const armMounts = [-1, 1].map((side) => ({
  upper: new T.Quaternion().setFromUnitVectors(
    new V(0.015783, side * 0.00624, -0.183718).normalize(),
    new V(0, 0, -1),
  ),
  lower: new T.Quaternion().setFromUnitVectors(
    new V(0.184, side * 0.001888, -0.01).normalize(),
    new V(1, 0, 0),
  ),
}))

export class Athlete {
  group = new T.Group()
  links = new Map<string, T.Group>()
  private feet = [new V(), new V()]
  private planted = [false, false]
  private lastPlayer?: Player
  private lastTime = -1
  constructor(parts: Map<string, T.Group>) {
    for (const [name, original] of parts) {
      const link = original.clone(true)
      link.scale.setScalar(scale)
      this.group.add(link)
      this.links.set(name, link)
    }
  }
  private place(name: string, p: T.Vector3, q: T.Quaternion) {
    const g = this.links.get(name)!
    g.position.copy(p)
    g.quaternion.copy(q)
  }
  pose(p: Player, clock: number) {
    this.group.position.copy(p.pos)
    this.group.rotation.z = p.yaw
    const dt = clock - this.lastTime
    const fresh = p !== this.lastPlayer || dt < 0 || dt > 0.12
    this.lastPlayer = p
    this.lastTime = clock
    const speed = p.velocity.length()
    const air = ease(p.jump / 0.32)
    const steps = (1 - air) * (1 - ease((p.bend + p.drive + p.lift) / 0.68))
    const pace = clamp(speed / 3.6) * steps
    const gait = Math.sin(p.stride) * pace
    const guard = p.guard * (1 - p.contest)
    const sway = Math.sin(clock * 3 + p.id * 2)
    const crouch = 0.05 + 0.087 * guard + 0.245 * p.bend + 0.079 * pace + 0.03 * p.dribble - 0.04 * p.lift
    const z = 1.265 - crouch + p.jump + 0.004 * sway - 0.035 * Math.cos(2 * p.stride) * pace
    const hip = new V(-0.115 * p.bend - 0.032 * guard, -0.026 * gait, z)
    const base = yaw(0.132 * gait + 0.14 * p.drive)
    // Let momentum carry the hips through the basket while keeping the
    // visor back from the front iron until the player is below it.
    const recoil = p.dunk * p.lift * (0.106 + 0.197 * p.follow)
    const spine = yaw(-0.21 * gait - 0.12 * p.dribble - 0.14 * p.lift).multiply(
      pitch(0.082 + 0.19 * pace + 0.19 * guard + 0.32 * p.bend - 0.094 * p.lift + 0.016 * sway - recoil),
    )
    const waist = hip.clone().add(new V(-0.006, 0, 0.071))
    this.place('pelvis', hip, base)
    this.place('waist_yaw_link', hip, spine)
    this.place('waist_roll_link', waist, spine)
    this.place('torso_link', waist, spine)
    for (const side of [-1, 1]) {
      const right = side < 0
      const index = right ? 0 : 1
      const prefix = right ? 'right_' : 'left_'
      const put = (name: string, pos: T.Vector3, rot: T.Quaternion) =>
        this.place(prefix + name + '_link', pos, rot)
      const limb = (x: number, y: number, z: number) => new V(x, y * side, z)
      const local = (v: T.Vector3) => v.applyAxisAngle(up, -p.yaw)
      const socket = hip
        .clone()
        .add(limb(0, 0.06445, -0.1027).multiplyScalar(scale).applyQuaternion(base))
      const thigh = socket
        .clone()
        .add(limb(0, 0.052, -0.03047).multiplyScalar(scale).applyQuaternion(base))
      // Lock each loaded shoe in court coordinates. Release the heel, then
      // bring the foot through at the cadence set by actual distance covered.
      const phase = (p.stride / (2 * Math.PI) + (right ? 0.5 : 0)) % 1
      const stride = 0.76 + speed * 0.126
      const support = 0.5 - 0.12 * pace
      const swing = clamp((phase - support) / (1 - support))
      const arc = Math.sin(Math.PI * swing) ** 2
      const travel =
        phase < support ? support - 2 * phase : 2 * ease(swing) - support - 2 * (1 - support) * swing
      const step = local(p.velocity.clone().normalize()).multiplyScalar(
        stride * travel * clamp(speed / 1.35) * steps,
      )
      const pitchAngle =
        0.43 * pace * Math.sin(2 * Math.PI * swing) + air * (0.21 + p.drive * (right ? 0.16 : 0.57))
      const shoeQ = yaw(side * 0.098 + 0.11 * p.lift).multiply(pitch(pitchAngle))
      const height =
        0.057 * Math.cos(pitchAngle) +
        Math.max(0.22 * Math.sin(pitchAngle), -0.105 * Math.sin(pitchAngle))
      const foot = limb(
        -0.055 - 0.054 * guard - side * (0.081 + 0.17 * p.drive) + step.x + 0.097 * p.lift,
        Math.max(0.097, 0.212 + 0.079 * guard + 0.035 * p.bend - 0.035 * pace + side * step.y),
        height + 0.19 * pace * arc + p.jump + p.drive * (right ? 0.39 : 0.08 * air),
      )
      const stance = phase < support && speed > 0.55 && p.jump === 0 && steps > 0
      const anchor = this.feet[index]
      if (stance && !fresh && this.planted[index]) {
        const planted = local(anchor.clone().sub(p.pos))
        foot.add(
          planted
            .sub(foot)
            .clampLength(0, 0.13)
            .multiplyScalar(steps * ease((support - phase) / 0.09) * ease((speed - 0.55) / 0.5)),
        )
      } else anchor.copy(foot).applyQuaternion(this.group.quaternion).add(p.pos)
      this.planted[index] = stance
      // A collision can reverse the root velocity in a single solver step.
      // The swing foot still needs time to change direction.
      if (!fresh) {
        const previous = this.links.get(prefix + 'ankle_roll_link')!.position
        const shift = foot
          .clone()
          .sub(previous)
          .setZ(0)
          .clampLength(0, 8 * dt)
        foot.x = previous.x + shift.x
        foot.y = previous.y + shift.y
      }
      const [knee, ankle] = chain(thigh, foot, limb(1, 0.115, 0), 0.306 * scale, 0.31757 * scale)
      const top = thigh.clone().sub(knee).normalize(),
        bottom = knee.clone().sub(ankle).normalize()
      const hinge = unit(top, bottom)
      const thighQ = frame(unit(hinge, top), hinge, top)
      const shinQ = frame(unit(hinge, bottom), hinge, bottom)
      put('hip_pitch', socket, base)
      const hipQ = thighQ.clone().multiply(pitch(-0.1749))
      put('hip_roll', thigh, hipQ)
      put(
        'hip_yaw',
        thigh.clone().add(limb(0.025, 0.00215, -0.12412).multiplyScalar(scale).applyQuaternion(hipQ)),
        hipQ,
      )
      put('knee', knee, shinQ)
      put('ankle_pitch', ankle.clone().add(new V(0, 0, 0.01756 * scale).applyQuaternion(shoeQ)), shoeQ)
      put('ankle_roll', ankle, shoeQ)

      const hub = waist
        .clone()
        .add(limb(0.004, 0.10021, 0.24778).multiplyScalar(scale).applyQuaternion(spine))
      const shoulder = hub
        .clone()
        .add(limb(0, 0.0404, -0.00285).multiplyScalar(scale).applyQuaternion(spine))
      const idle = limb(
        0.23 + 0.12 * guard + 0.29 * gait * side,
        0.082 + 0.34 * guard,
        -0.37 + 0.122 * guard + 0.095 * side * gait,
      )
      if (!right) idle.lerp(new V(0.31, 0.22, -0.09), p.dribble)
      idle.lerp(right ? limb(0.16, 0.02, 0.548) : limb(0.23, 0.29, 0.25), p.contest)
      idle.add(shoulder)
      const lift = right ? p.lift : 0.52 * p.lift
      const reach = right ? p.reach : p.reach * (1 - p.dribble)
      const aim = local(p.hand.clone().sub(p.pos))
      const palm = grips[index].clone().slerp(tucked[index], ease((0.38 - aim.x) / 0.16))
      // Once the arms start relaxing, never seek the old release point.
      const follow = p.follow > 0 && p.reach < 1 ? 1 : p.follow
      const peel = Math.max(follow, ease((p.lift - 0.62) / 0.26))
      if (right) {
        // Lift through the pocket with the elbow tucked, under the ball.
        // Roll onto the fingertips on the last part of the extension.
        palm
          .slerp(pocket, ease(p.lift / 0.29))
          .slerp(set, ease((p.lift - 0.24) / 0.44))
          .slerp(push, ease((p.lift - 0.77) / 0.23) * ease((aim.x - 0.35) / 0.12) * (1 - p.drive))
          .slerp(dunk, p.dunk)
          .slerp(over, p.dribble)
      } else palm.slerp(guide, ease((p.lift - 0.16) / 0.59))
      const contact = new V(0.162, -0.134 * side, 0)
      const grip = aim.sub(contact.applyQuaternion(palm))
      if (right) {
        const end = new V(0.335, 0.048, 0.481).lerp(new V(0.234, -0.157, 0.355), p.dunk)
        grip.lerp(shoulder.clone().add(end), follow)
        palm.slerp(finish, follow)
      } else {
        const freeArm = new V(0.37, 0.042, 0.26).lerp(new V(0.075, 0.32, -0.15), p.dunk)
        grip.lerp(shoulder.clone().add(freeArm), peel)
      }
      const wrist = idle.lerp(grip, reach)
      // Avoid a fully folded elbow as a loose rebound passes the shoulder.
      wrist.x = Math.max(wrist.x, shoulder.x + 0.102)
      const previous = this.links.get(prefix + 'wrist_yaw_link')!
      if (!fresh) {
        wrist
          .sub(previous.position)
          .clampLength(0, dt * (reach < 1 ? 7.8 : 11))
          .add(previous.position)
      }
      // Rotate the bend plane with the forearm. A fixed downward pole
      // crosses the reach axis on an overhead dunk and flips the elbow.
      const pole = unit(Y, wrist.clone().sub(shoulder)).add(limb(0, 0.39 - 0.25 * lift, 0))
      const [elbow, tip] = chain(shoulder, wrist, pole, 0.1845 * scale, 0.18428 * scale)
      const upper = shoulder.clone().sub(elbow).normalize(),
        fore = tip.clone().sub(elbow).normalize()
      const bend = unit(upper, fore)
      const upperQ = frame(unit(bend, upper), bend, upper).multiply(armMounts[index].upper)
      const lowerQ = frame(fore, bend, unit(fore, bend)).multiply(armMounts[index].lower)
      const target = lowerQ.clone().slerp(palm, reach)
      const roll =
        fresh || reach === 1 ? target : previous.quaternion.clone().rotateTowards(target, dt * 24)
      put(
        'shoulder_pitch',
        hub,
        spine.clone().multiply(new T.Quaternion().setFromAxisAngle(new V(1, 0, 0), side * 0.279)),
      )
      put('shoulder_roll', shoulder, upperQ)
      put(
        'shoulder_yaw',
        shoulder.clone().add(limb(0, 0.00624, -0.1032).multiplyScalar(scale).applyQuaternion(upperQ)),
        upperQ,
      )
      put('elbow', elbow, lowerQ)
      const wristBase = elbow
        .clone()
        .add(limb(0.1, 0.001888, -0.01).multiplyScalar(scale).applyQuaternion(lowerQ))
      put('wrist_roll', wristBase, lowerQ)
      put('wrist_pitch', wristBase.add(new V(0.038 * scale, 0, 0).applyQuaternion(lowerQ)), lowerQ)
      put('wrist_yaw', tip, roll)
    }
  }
}
