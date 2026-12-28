import * as T from 'three'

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
