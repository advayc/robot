import * as T from 'three'

const geomMatrix = new T.Matrix4()

/** MuJoCo stores consecutive row-major 3×3 rotation matrices in geom_xmat. */
export function setGeomRotation(rotation: T.Quaternion, r: ArrayLike<number>, i: number) {
  geomMatrix.set(
    r[i],
    r[i + 1],
    r[i + 2],
    0,
    r[i + 3],
    r[i + 4],
    r[i + 5],
    0,
    r[i + 6],
    r[i + 7],
    r[i + 8],
    0,
    0,
    0,
    0,
    1,
  )
  return rotation.setFromRotationMatrix(geomMatrix)
}

/** MuJoCo capsule/cylinder frames use Z along the long axis; Three uses Y. */
export function geometry(type: number, size: number[]) {
  const [x, y, z] = size
  if (type === 0) return new T.PlaneGeometry(x * 2, y * 2)
  if (type === 2) return new T.SphereGeometry(x, 48, 32)
  if (type === 3) return new T.CapsuleGeometry(x, y * 2, 8, 20).rotateX(Math.PI / 2)
  if (type === 5) return new T.CylinderGeometry(x, x, y * 2, 32).rotateX(Math.PI / 2)
  if (type === 6) return new T.BoxGeometry(x * 2, y * 2, z * 2)
  throw new Error('Unsupported sports geometry type ' + type)
}

export function canvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  draw(ctx)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}
export function flatLine(points: T.Vector3[], color: number, transparency = 1) {
  return new T.Line(
    new T.BufferGeometry().setFromPoints(points),
    new T.LineBasicMaterial({ color, transparent: transparency < 1, opacity: transparency }),
  )
}
