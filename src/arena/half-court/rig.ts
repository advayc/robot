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
  const perp = pole.clone().addScaledVector(axis, -axis.dot(pole)).normalize()
  const joint = root
    .clone()
    .addScaledVector(axis, along)
    .addScaledVector(perp, Math.sqrt(Math.max(0, a * a - along * along)))
  return [joint, root.clone().addScaledVector(axis, dist)]
}

export class Athlete {
  group = new T.Group()
  links = new Map<string, T.Group>()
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
    const pace = clamp(p.velocity.length() / 3.6)
    const gait = Math.sin(p.stride) * pace
    const guard = p.guard * (1 - p.contest)
    const sway = Math.sin(clock * 3 + p.id * 2)
    const crouch =
      0.046 + 0.068 * guard + 0.17 * p.bend + 0.055 * pace + 0.033 * p.dribble - 0.04 * p.lift
    const z = 1.265 - crouch + p.jump + 0.006 * sway + 0.033 * Math.cos(2 * p.stride) * pace
    const hip = new V(0, -0.032 * gait, z)
    const base = yaw(0.142 * gait)
    const spine = yaw(-0.17 * gait - 0.095 * p.reach + 0.18 * p.follow).multiply(
      pitch(0.054 + 0.16 * pace + 0.12 * guard + 0.18 * p.bend - 0.129 * p.lift + 0.019 * sway),
    )
    const waist = hip.clone().add(new V(-0.006, 0, 0.071))
    this.place('pelvis', hip, base)
    this.place('waist_yaw_link', hip, spine)
    this.place('waist_roll_link', waist, spine)
    this.place('torso_link', waist, spine)
    for (const side of [-1, 1]) {
      const prefix = side < 0 ? 'right_' : 'left_'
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
      // In stance the foot travels backward at the runner's speed. Swing
      // brings it past the other foot with a raised toe and bent knee.
      const phase = (p.stride / Math.PI / 2 + (side < 0 ? 0.5 : 0)) % 1
      const stride = 0.76 + p.velocity.length() * 0.126
      const support = 0.5 - 0.12 * pace
      const travel =
        phase < support
          ? support - 2 * phase
          : support * (2 * ease((phase - support) / (1 - support)) - 1)
      const swing = Math.sin(Math.PI * clamp((phase - support) / (1 - support)))
      const step = local(p.velocity.clone().normalize()).multiplyScalar(
        stride * travel * clamp(p.velocity.length() / 1.35),
      )
      const lead = side < 0 ? 1 : -1
      const foot = limb(
        -0.06 - 0.07 * guard + lead * (0.075 + 0.34 * p.drive),
        0.219 + 0.083 * guard + 0.044 * p.bend,
        0.064 + 0.22 * pace * swing * swing + p.jump + p.drive * (side < 0 ? 0.34 : 0.09),
      ).add(step)
      const [knee, ankle] = chain(thigh, foot, limb(1, 0.115, 0), 0.306 * scale, 0.31757 * scale)
      const top = thigh.clone().sub(knee).normalize(),
        bottom = knee.clone().sub(ankle).normalize()
      const hinge = unit(top, bottom)
      const thighQ = frame(unit(hinge, top), hinge, top)
      const shinQ = frame(unit(hinge, bottom), hinge, bottom)
      const shoeQ = yaw(side * 0.085).multiply(
        pitch(0.59 * p.drive + 0.3 * pace * swing * Math.cos(Math.PI * phase)),
      )
      put('hip_pitch', socket, thighQ)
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
      const right = side < 0
      const idle = limb(
        0.19 + 0.09 * guard + 0.21 * gait * side,
        0.096 + 0.31 * guard,
        -0.42 + 0.084 * guard + 0.08 * side * gait,
      ).add(shoulder)
      const contest = right ? limb(0.13, 0.07, 0.546) : limb(0.23, 0.36, 0.21)
      idle.lerp(shoulder.clone().add(contest), p.contest)
      const lift = right ? p.lift : 0.52 * p.lift
      const reach = right ? p.reach : p.reach * (1 - p.dribble) * (1 - ease((p.lift - 0.42) / 0.41))
      const aim = local(p.hand.clone().sub(p.pos))
      const normal = right ? new V(0.43, 0.79, 0.448) : new V(0.32, -0.93, 0.17)
      const cock = ease((p.lift - 0.08) / 0.66)
      if (right)
        normal
          .lerp(new V(0.88, 0.12, 0.47), cock)
          .lerp(new V(0, 0, -1), p.dribble)
          .normalize()
      normal.normalize()
      // Palm normals point inwards. The local X axis runs down the fingers.
      const finger = new V(0.97, side * 0.03, 0.11)
      if (right) finger.lerp(new V(-0.44, 0, 0.88), cock)
      finger.addScaledVector(normal, -normal.dot(finger)).normalize()
      const palm = frame(
        finger,
        normal.clone().multiplyScalar(-side),
        unit(finger, normal).multiplyScalar(-side),
      )
      if (right) palm.slerp(pitch(0.48), p.dunk)
      const grip = aim.clone().addScaledVector(normal, -0.144).addScaledVector(finger, -0.137)
      if (right) grip.lerp(aim.clone().add(new V(-0.161, 0, 0.037)), p.dunk)
      const wrist = idle.lerp(grip, reach)
      if (right) {
        const end = new V(0.305, 0.048, 0.48).lerp(new V(0.419, 0.062, 0.399), p.dunk)
        wrist.lerp(shoulder.clone().add(end), p.follow)
      } else {
        wrist.lerp(shoulder.clone().add(new V(0.379, 0.067, 0.165)), p.lift * 0.92 * (1 - reach))
      }
      // Rotate the bend plane with the forearm. A fixed downward pole
      // crosses the reach axis on an overhead dunk and flips the elbow.
      const pole = unit(Y, wrist.clone().sub(shoulder)).add(limb(0, 0.39 - 0.25 * lift, 0))
      const [elbow, tip] = chain(shoulder, wrist, pole, 0.1845 * scale, 0.18428 * scale)
      const upper = shoulder.clone().sub(elbow).normalize(),
        fore = tip.clone().sub(elbow).normalize()
      const bend = unit(upper, fore)
      const upperQ = frame(unit(bend, upper), bend, upper)
      const lowerQ = frame(fore, bend, unit(fore, bend))
      const roll = lowerQ.clone().slerp(palm, reach)
      if (right) roll.slerp(pitch(0.92), p.follow)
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
      put('wrist_roll', elbow.clone().addScaledVector(fore, 0.1 * scale), lowerQ)
      put('wrist_pitch', elbow.clone().addScaledVector(fore, 0.138 * scale), lowerQ)
      put('wrist_yaw', tip, roll)
    }
  }
}
