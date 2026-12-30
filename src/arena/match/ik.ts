import * as T from 'three'

const V = T.Vector3,
  X = new V(1, 0, 0),
  up = new V(0, 0, 1),
  Y = new V(0, 1, 0)
export const unit = (x: T.Vector3, y: T.Vector3) => new V().crossVectors(x, y).normalize()
export const pitch = (a: number) => new T.Quaternion().setFromAxisAngle(Y, a)
export const yaw = (a: number) => new T.Quaternion().setFromAxisAngle(up, a)
export function frame(x: T.Vector3, y: T.Vector3, z: T.Vector3) {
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

// Offsets in public/embodiments/g1.xml, in their parent link's frame.
// The elbow turns about local Y. Both castings share that hinge even though
// neither of their centre lines runs through the middle of the bearings.
const upperX = 0.015783,
  upperZ = 0.1032 + 0.080518,
  upperLength = Math.hypot(upperX, upperZ),
  upperAngle = Math.atan2(upperZ, upperX)
export const palmLength = 0.14

export function shoulderMount(waist: T.Vector3, spine: T.Quaternion, scale: number, side: number) {
  const hub = new V(0.0039563, side < 0 ? -0.10021 : 0.10022, 0.24778)
    .multiplyScalar(scale)
    .applyQuaternion(spine)
    .add(waist)
  const mount = spine
    .clone()
    .multiply(new T.Quaternion(side * 0.139201, 1.38722e-5, -side * 9.86868e-5, 0.990264).normalize())
  const shoulder = new V(0, side * 0.038, -0.013831).multiplyScalar(scale).applyQuaternion(mount).add(hub)
  return { hub, mount, shoulder }
}

// Carry the elbow plane across a lateral reach where the usual pole can
// vanish and reverse. Limit only the swivel about the line of reach, so a
// fast strike can still reach the ball on the correct frame.
export class ArmBend {
  private origin = new V()
  private axis = new V()
  private pole = new V()
  private time = -1
  guide(origin: T.Vector3, delta: T.Vector3, hint: T.Vector3, time: number, tracked: boolean) {
    const dt = time - this.time
    const axis = delta.clone().normalize()
    if (!axis.lengthSq()) axis.set(1, 0, 0)
    const pole = hint.clone().addScaledVector(axis, -hint.dot(axis))
    // A new point can teleport a player without rewinding the game clock.
    // Tracked elbows already have a continuous bend plane from the sport.
    const continuous = dt >= 0 && dt <= 0.2 && origin.distanceToSquared(this.origin) < 0.45 ** 2
    if (continuous && (!tracked || pole.lengthSq() < 1e-6)) {
      const previous = this.pole.applyQuaternion(new T.Quaternion().setFromUnitVectors(this.axis, axis))
      const angle = Math.atan2(axis.dot(new V().crossVectors(previous, pole)), previous.dot(pole))
      pole.copy(previous).applyAxisAngle(axis, T.MathUtils.clamp(angle, -dt * 12, dt * 12))
    }
    if (pole.lengthSq() < 1e-10) pole.crossVectors(axis, Math.abs(axis.z) < 0.9 ? up : Y)
    this.time = time
    this.origin.copy(origin)
    this.axis.copy(axis)
    this.pole.copy(pole.normalize())
    return pole
  }
}

// With a free hand, include the palm in the distal link. Drawing the hand
// into a guard flexes the wrist, instead of reversing a fixed palm offset
// when it passes within 14 cm of the shoulder. A measured grip specifies
// the wrist pivot itself and supplies the hand rotation separately.
export function solveArm(
  shoulder: T.Vector3,
  goal: T.Vector3,
  pole: T.Vector3,
  scale: number,
  side: number,
  wrist?: { twist: number; flex: number },
) {
  const axis = goal.clone().sub(shoulder)
  const reach = axis.length()
  if (reach) axis.divideScalar(reach)
  else axis.set(1, 0, 0)
  const twist = wrist?.twist ?? 0
  const flex = wrist?.flex ?? -1.52 * Math.max(0, 1 - reach / 0.35)
  const hand = wrist ? 0 : palmLength / scale
  const upper = new V(upperX, side * 0.00624, -upperZ)
  const lower = new V(0.138, side * 0.00188791, -0.01).add(
    new V(0.046 + hand, 0, 0).applyAxisAngle(Y, flex).applyAxisAngle(X, twist),
  )
  // The component along the hinge is constant. Solve the cosine law
  // in the perpendicular plane, then align the whole bent arm in 3D.
  const a = upperLength
  const b = Math.hypot(lower.x, lower.z)
  const d2 = (reach / scale) ** 2 - (upper.y + lower.y) ** 2
  const cosine = (d2 - a * a - b * b) / (2 * a * b)
  const angle =
    upperAngle - Math.atan2(-lower.z, lower.x) - Math.acos(T.MathUtils.clamp(cosine, -0.9999, 0.9999))
  const local = lower.applyAxisAngle(Y, angle).add(upper).normalize()
  const localZ = unit(local, upper)
  const worldZ = unit(axis, pole)
  if (!worldZ.lengthSq()) worldZ.crossVectors(axis, Math.abs(axis.z) < 0.9 ? up : Y).normalize()
  const upperQ = frame(axis, unit(worldZ, axis), worldZ).multiply(
    frame(local, unit(localZ, local), localZ).invert(),
  )
  const lowerQ = upperQ.clone().multiply(pitch(angle))
  const elbow = upper.multiplyScalar(scale).applyQuaternion(upperQ).add(shoulder)
  return { elbow, upperQ, lowerQ, flex, twist }
}

export const straightWrist = { twist: 0, flex: 0 }

export function wristAngles(forearm: T.Quaternion, palm: T.Quaternion) {
  const normal = up.clone().applyQuaternion(palm).applyQuaternion(forearm.clone().invert())
  return {
    twist: T.MathUtils.clamp(Math.atan2(-normal.y, normal.z), -1.97222, 1.97222),
    flex: Math.asin(T.MathUtils.clamp(normal.x, -1, 1)),
  }
}

// A paddle fixes the yaw bearing as well as its centre. Roll and pitch
// upstream to line up that bearing. Pitch changes the last 46 mm of the
// chain, so refine the elbow against the same grip point at each step.
export function solveGrip(
  shoulder: T.Vector3,
  pivot: T.Vector3,
  pole: T.Vector3,
  scale: number,
  side: number,
  palm: T.Quaternion,
  previous?: { twist: number; change: number },
) {
  let arm = solveArm(shoulder, pivot, pole, scale, side, straightWrist)
  const reach = pivot.distanceTo(shoulder) / scale
  for (let i = 0; i < 4; i++) {
    const wrist = wristAngles(arm.lowerQ, palm)
    // At full stretch there is less room for the wrist to curl.
    const limit = Math.min(1.03, Math.sqrt(Math.max(0, 30 * (0.36878 - reach))))
    wrist.twist = arm.twist * 0.3 + wrist.twist * 0.7
    // The palm normal can cross the atan2 seam on a backhand. Apply
    // the travel budget inside the solve so the grip point stays fixed.
    if (previous)
      wrist.twist = T.MathUtils.clamp(
        wrist.twist,
        previous.twist - previous.change,
        previous.twist + previous.change,
      )
    wrist.flex = T.MathUtils.clamp(arm.flex * 0.3 + wrist.flex * 0.7, -limit, limit)
    arm = solveArm(shoulder, pivot, pole, scale, side, wrist)
  }
  return arm
}

type Arm = ReturnType<typeof solveArm>
type Shoulder = ReturnType<typeof shoulderMount>

// Keep the elbow a single hinge while steering a rapid change of pose.
// Interpolating the two absolute rotations independently can pull the
// forearm sideways out of its bearings.
export function steerArm(arm: Arm, upper: T.Quaternion, lower: T.Quaternion, limit: number) {
  const distance = Math.max(upper.angleTo(arm.upperQ), lower.angleTo(arm.lowerQ))
  if (distance <= limit) return
  const fraction = limit / distance
  const start = upper.clone().invert().multiply(lower)
  const end = arm.upperQ.clone().invert().multiply(arm.lowerQ)
  arm.upperQ.slerp(upper, 1 - fraction)
  arm.lowerQ.copy(arm.upperQ).multiply(start.clone().slerp(end, fraction))
  const arc = lower.angleTo(arm.lowerQ)
  if (arc > limit) {
    arm.upperQ.slerp(upper, 1 - limit / arc)
    arm.lowerQ.copy(arm.upperQ).multiply(start.slerp(end, (fraction * limit) / arc))
  }
}

export function placeArm(
  put: (name: string, pos: T.Vector3, q: T.Quaternion) => void,
  { hub, mount, shoulder }: Shoulder,
  { upperQ, lowerQ, flex, twist }: Arm,
  scale: number,
  side: number,
  palm?: T.Quaternion,
  nominalLength?: number,
) {
  const offset = (x: number, y: number, z: number, q: T.Quaternion) =>
    new V(x, side * y, z).multiplyScalar(scale).applyQuaternion(q)
  put('shoulder_pitch', hub, mount)
  put('shoulder_roll', shoulder, upperQ)
  const swivel = offset(0, 0.00624, -0.1032, upperQ).add(shoulder)
  put('shoulder_yaw', swivel, upperQ)
  const elbow = offset(upperX, 0, -0.080518, upperQ).add(swivel)
  put('elbow', elbow, lowerQ)
  const pivot = offset(0.1, 0.00188791, -0.01, lowerQ).add(elbow)
  const rollQ = lowerQ.clone().multiply(new T.Quaternion().setFromAxisAngle(X, twist))
  put('wrist_roll', pivot, rollQ)
  const pitchBase = offset(0.038, 0, 0, rollQ).add(pivot)
  const pitchQ = rollQ.clone().multiply(pitch(flex))
  put('wrist_pitch', pitchBase, pitchQ)
  const tip = offset(0.046, 0, 0, pitchQ).add(pitchBase)
  if (nominalLength) tip.sub(elbow).setLength(nominalLength).add(elbow)
  put('wrist_yaw', tip, palm ?? pitchQ)
}
