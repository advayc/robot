import * as T from 'three'

export function maple(width: number, length: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const c = canvas.getContext('2d')!
  let seed = 37
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  c.fillStyle = '#aa865e'
  c.fillRect(0, 0, 1024, 1024)
  for (let y = 0; y < 1024; y += 24) {
    for (let x = -Math.floor(random() * 320); x < 1024; x += 320) {
      const l = Math.floor(random() * 14)
      c.fillStyle = `rgb(${190 + l}, ${156 + l}, ${119 + l})`
      c.fillRect(x, y, 319.5, 23.65)
      for (let i = 0; i < 35; i++) {
        c.fillStyle = i % 2 ? '#71442513' : '#fff8e222'
        c.fillRect(x + random() * 135, y + random() * 23, 15 + random() * 164, 0.65)
      }
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.colorSpace = T.SRGBColorSpace
  map.repeat.set(width / 4.5, length / 4.5)
  map.anisotropy = 8
  return map
}

// Inward-facing walls let wide and overhead cameras look through the perimeter.
export function courtWalls(scene: T.Scene, x: number, y: number) {
  const wall = document.createElement('canvas')
  wall.width = 1024
  wall.height = 1024
  const ctx = wall.getContext('2d')!
  const paint = ctx.createLinearGradient(0, 0, 0, 1024)
  paint.addColorStop(0, '#16253a')
  paint.addColorStop(0.56, '#304766')
  paint.addColorStop(0.78, '#243650')
  paint.addColorStop(0.781, '#416ea1')
  paint.addColorStop(0.79, '#345b87')
  paint.addColorStop(0.97, '#2b506f')
  paint.addColorStop(1, '#13253c')
  ctx.fillStyle = paint
  ctx.fillRect(0, 0, 1024, 1024)
  const glow = ctx.createRadialGradient(512, 295, 20, 512, 295, 515)
  glow.addColorStop(0, '#acdaff3b')
  glow.addColorStop(1, '#9cc8ff00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 1024, 1024)
  ctx.fillStyle = '#10203950'
  for (let i = 0; i < 1024; i += 256) ctx.fillRect(i, 805, 2, 219)
  const map = new T.CanvasTexture(wall)
  map.wrapS = T.RepeatWrapping
  map.colorSpace = T.SRGBColorSpace
  const surface = new T.MeshStandardMaterial({ map, roughness: 0.92 })
  for (const side of [-1, 1]) {
    for (const [width, px, py, angle] of [
      [x * 2, 0, side * y, side === 1 ? 0 : Math.PI],
      [y * 2, side * x, 0, (-side * Math.PI) / 2],
    ]) {
      const face = new T.PlaneGeometry(width, 6)
      const uv = face.attributes.uv
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * Math.round(width / 5))
      const panel = new T.Mesh(face, surface)
      panel.position.set(px, py, 3)
      panel.rotation.order = 'ZXY'
      panel.rotation.set(Math.PI / 2, 0, angle)
      scene.add(panel)
    }
  }
}
