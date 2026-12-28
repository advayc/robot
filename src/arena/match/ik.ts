import * as T from 'three'

const V = T.Vector3,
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

// The castings are slightly offset from the axes of the analytical links.
export const armMounts = [-1, 1].map((side) => ({
  upper: new T.Quaternion().setFromUnitVectors(
    new V(0.015783, side * 0.00624, -0.183718).normalize(),
    new V(0, 0, -1),
  ),
  lower: new T.Quaternion().setFromUnitVectors(
    new V(0.184, side * 0.001888, -0.01).normalize(),
    new V(1, 0, 0),
  ),
}))
