import * as T from 'three'
import { canvasTexture } from '../view'
import { arc, board } from './game'

const navy = '#091832'
const ivory = '#fff8e9'
const cobalt = '#1557c2'

// The same cut of the robot visor fits in the centre seal and the basket pad.
export function crest(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
  c.save()
  c.translate(x, y)
  c.scale(size / 100, size / 100)
  const shape = (path: string, fill: string, stroke?: string, width = 0) => {
    const p = new Path2D(path)
    c.fillStyle = fill
    c.fill(p)
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = width
      c.stroke(p)
    }
  }
  c.lineJoin = 'round'
  const shield = 'M-84 -46 Q0 -104 84 -46 L76 26 L48 62 L0 86 L-48 62 L-76 26Z'
  shape(shield, navy, navy, 16)
  shape(shield, navy, ivory, 8)
  shape('M-63 -34 Q0 -83 63 -34 L38 -37 Q24 -49 17 -51 L22 -39 H-22 L-17 -51 Q-24 -49 -38 -37 Z', cobalt)
  shape('M-70 -13 L-54 -28 H54 L70 -13 V14 L54 14 L43 39 L0 61 L-43 39 L-54 14 H-70Z', ivory)
  shape('M-58 -11 L-51 -17 H51 L58 -11 V2 H46 L34 23 H-34 L-46 2 H-58Z', navy)
  shape('M-38 -4 L-10 0 L-14 11 H-31Z M38 -4 L10 0 L14 11 H31Z', '#4aa5ff')
  shape('M-23 36 H23 L0 47Z', navy)
  c.restore()
}

// Vary the plank lengths, grain and clear finish without fetching any assets.
function hardwood() {
  const floor = canvasTexture(2880, 2520, (c) => {
    let seed = 54
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
    c.fillStyle = '#947248'
    c.fillRect(0, 0, 2880, 2520)
    for (let row = 0; row < 2520; row += 13) {
      for (let x = -Math.floor(next() * 230); x < 2880;) {
        const length = 72 + Math.floor(next() * 226)
        const shade = next() * 22
        c.fillStyle = 'rgb(' + (185 + shade) + ',' + (141 + shade) + ',' + (91 + shade) + ')'
        c.fillRect(x, row, length - 0.48, 12.43)
        for (let i = 0; i < 22; i++) {
          c.fillStyle = i % 2 ? '#77432317' : '#fff4cb32'
          const grain = next() * 0.75
          c.fillRect(x + length * grain, row + next() * 12, length * next() * 0.25, 0.48)
        }
        x += length
      }
    }
    // Metres from the basket. The inlays and lines share a single surface
    // so they cannot Z-fight as the camera drops down to the sideline.
    c.translate(2160, 1260)
    c.scale(120, 120)
    c.beginPath()
    c.rect(-18, -10.5, 24, 21)
    c.rect(-14, -8.68, 17.1, 17.36)
    c.fillStyle = '#070d1af9'
    c.fill('evenodd')
    c.beginPath()
    c.rect(-14, -8.68, 17.1, 17.36)
    c.rect(-12.75, -7.62, 14.325, 15.24)
    c.fillStyle = '#071836f3'
    c.fill('evenodd')
    c.lineWidth = 0.055
    c.strokeStyle = cobalt
    c.strokeRect(-13.89, -8.57, 16.86, 17.14)
    const theta = Math.asin(6.706 / arc)
    c.beginPath()
    c.moveTo(1.575, 6.706)
    c.arc(0, 0, arc, Math.PI - theta, Math.PI + theta)
    c.lineTo(1.575, -6.706)
    c.fillStyle = '#ffeac177'
    c.fill()
    c.strokeStyle = navy
    c.lineWidth = 0.068
    c.stroke()
    c.fillStyle = '#08234af2'
    c.fillRect(-4.215, -2.44, 5.79, 4.88)
    c.fillStyle = '#114590cd'
    c.fillRect(-4.215, -1.83, 5.79, 3.66)
    c.strokeStyle = ivory
    c.lineWidth = 0.05
    c.strokeRect(-4.215, -2.44, 5.79, 4.88)
    c.strokeRect(-12.75, -7.62, 14.325, 15.24)
    const circle = (x: number, r: number, start = 0.5, end = 1.5) => {
      c.beginPath()
      c.arc(x, 0, r, start * Math.PI, end * Math.PI)
      c.stroke()
    }
    c.strokeStyle = navy
    circle(-4.215, 1.829)
    c.strokeStyle = ivory
    c.setLineDash([0.33, 0.26])
    circle(-4.215, 1.829, -0.5, 0.5)
    c.setLineDash([])
    circle(0, 1.22)
    for (const side of [-1, 1]) {
      c.fillStyle = ivory
      for (const x of [-0.59, -1.52, -2.43, -3.36]) c.fillRect(x, side * 2.44, 0.05, side * 0.17)
      c.fillRect(0, side * 1.195, board, side * 0.05)
      c.fillRect(-9.1, side * 7.62, 0.05, side * 0.3)
      c.fillStyle = cobalt
      c.fillRect(-12.78, side * 7.75, 14.38, side * 0.1)
      c.fillRect(-12.78, side * 8.16, 14.38, side * 0.04)
      c.save()
      c.translate(2.35, 4.39 * side)
      c.rotate(-Math.PI / 2)
      c.scale(0.01, 0.01)
      c.fillStyle = ivory
      c.font = '900 104px "Arial Black", sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(side > 0 ? '3  ×  3' : 'R O B O T', 0, 0, 480)
      c.restore()
    }
    c.strokeStyle = navy
    c.lineWidth = 0.045
    circle(-10.75, 1.73, 0, 2)
    c.strokeStyle = ivory
    c.lineWidth = 0.048
    circle(-10.75, 1.81, 0, 2)
    crest(c, -10.75, 0, 1.64)
    const light = c.createRadialGradient(-4, 0, 1, -4, 0, 13)
    light.addColorStop(0, '#ffda9c14')
    light.addColorStop(0.53, '#58280a08')
    light.addColorStop(1, '#030c1b99')
    c.fillStyle = light
    c.fillRect(-18, -10.5, 24, 21)
  })
  const mesh = new T.Mesh(
    new T.PlaneGeometry(24, 21),
    new T.MeshStandardMaterial({ map: floor, roughness: 0.19, metalness: 0.035 }),
  )
  mesh.position.x = -6
  mesh.receiveShadow = true
  return mesh
}

const V = T.Vector3

// Group static architectural details by surface instead of submitting a draw
// call per row, stair, light, railing and chair.
function surfaces() {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const tint = new T.Color()
  function quad(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, base: number, top = base) {
    const i = positions.length / 3
    for (const p of [a, b, c, d]) positions.push(p.x, p.y, p.z)
    for (const color of [base, top]) {
      tint.setHex(color)
      colors.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b)
    }
    indices.push(i, i + 1, i + 2, i + 2, i + 3, i)
  }
  function finish() {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setIndex(indices)
    return geo
  }
  return { quad, finish }
}

function seats() {
  const { quad, finish } = surfaces()
  // Local +Y faces the playing surface.
  function face(
    z: number,
    y: number,
    w: number,
    h: number,
    back: number,
    width: number,
    low: number,
    high: number,
  ) {
    quad(new V(w, y, z), new V(-w, y, z), new V(-width, back, h), new V(width, back, h), low, high)
  }
  face(0.09, -0.14, 0.13, 0.42, -0.14, 0.13, 0x111927, 0x060b17)
  face(0.36, -0.12, 0.21, 0.85, -0.23, 0.235, 0x0a1425, 0x2d405d)
  face(0.85, -0.23, 0.235, 0.895, -0.24, 0.192, 0x2d405d, 0x4a6480)
  face(0.27, 0.22, 0.19, 0.36, 0.23, 0.21, 0x09111d, 0x293a4c)
  face(0.36, 0.23, 0.21, 0.36, -0.12, 0.21, 0x35485e, 0x0a1425)
  return finish()
}

export function stands(scene: T.Scene, cutaway: T.Plane, center = -6) {
  const { quad, finish } = surfaces()
  const chairs: T.Matrix4[] = []
  const tints: T.Color[] = []
  // A superellipse rounds the corners of the lower and upper bowls, leaving
  // the long rows almost parallel to the sidelines.
  const sections = 16
  function at(section: number, depth: number, height: number) {
    const angle = (section * 2 * Math.PI) / sections
    const x = Math.cos(angle),
      y = Math.sin(angle)
    const scale = (x ** 4 + y ** 4) ** -0.25
    return new V(center + x * scale * (13 + depth), y * scale * (10.6 + depth), height)
  }
  function ribbon(
    from: number,
    to: number,
    r: number,
    z: number,
    endR: number,
    endZ: number,
    base: number,
    top = base,
  ) {
    quad(at(to, r, z), at(from, r, z), at(from, endR, endZ), at(to, endR, endZ), base, top)
  }
  for (let s = 0; s < sections; s++) {
    const left = s - 0.5,
      right = s + 0.5
    const tunnel = s % 4 === 1
    const aisle = 0.14
    for (let j = 0; j < 4; j++) {
      const a = left + j / 4,
        b = a + 0.25
      ribbon(a, b, 0, -0.05, 0, 0.31, 0x070d13, 0x202b3b)
      ribbon(a, b, 0, 0.31, 0, 0.34, 0x526276)
      ribbon(a, b, 6.2, 3.1, 6.2, 3.68, 0x030913, 0x131f31)
      ribbon(a, b, 6.15, 3.68, 6.15, 3.73, 0x5781ce)
      ribbon(a, b, 6.15, 3.73, 6.15, 4.22, 0x142d5a, 0x0a1b37)
      ribbon(a + 0.014, b - 0.014, 6.13, 3.94, 6.13, 4.035, j === 0 ? 0x3363b2 : 0x204076)
      ribbon(a, b, 6.15, 4.22, 6.15, 4.26, 0x5a7db0)
      ribbon(a, b, 6.15, 4.26, 6.15, 4.51, 0x1a2432)
      ribbon(a, b, 6.8, 4.48, 6.8, 5.83, 0x020714, 0x122137)
      ribbon(a + 0.01, b - 0.01, 6.78, 5.31, 6.78, 5.4, 0x6c6f75)
      ribbon(a, b, 6.12, 5.57, 6.12, 5.85, 0x0d1723, 0x455363)
    }
    for (let row = 0; row < 18; row++) {
      const upper = row >= 8
      const r = (upper ? 6.55 : 0.12) + (upper ? row - 8 : row) * 0.81
      const h = upper ? 5.85 + (row - 8) * 0.48 : 0.34 + row * 0.39
      const cut = tunnel && !upper && row >= 4
      const start = left + (cut ? 0.29 : aisle)
      const end = right - (cut ? 0.03 : 0)
      const step = upper ? 0.48 : 0.39
      for (let j = 0; j < 4; j++) {
        const a = left + j / 4,
          b = a + 0.25
        ribbon(a, b, r - 0.11, h, r + 0.7, h, 0x162333, 0x050c19)
        ribbon(a, b, r + 0.7, h, r + 0.7, h + step, 0x050912, 0x122133)
      }
      if (!upper && row > 0 && row < 7 && !cut) {
        const a = at(left + 0.084, r - 0.08, h + 0.83),
          b = at(left + 0.084, r + 0.73, h + 0.83 + step)
        const a2 = a.clone().setZ(a.z + 0.038),
          b2 = b.clone().setZ(b.z + 0.038)
        quad(b, a, a2, b2, 0x273340, 0x5a687e)
        quad(a, b, b2, a2, 0x273340, 0x5a687e)
        if (row % 2)
          ribbon(left + 0.082, left + 0.089, r - 0.08, h, r - 0.08, h + 0.83, 0x182330, 0x465674)
      }
      if (!cut) {
        ribbon(left, start, r - 0.11, h + 0.012, r + 0.7, h + 0.012, 0x475364, 0x1b2531)
        ribbon(left, start, r + 0.68, h, r + 0.68, h + step, 0x172332, 0x475060)
        ribbon(
          left + 0.014,
          left + 0.04,
          r + 0.677,
          h + step - 0.06,
          r + 0.677,
          h + step - 0.028,
          0xe7cb93,
        )
      }
      const a = at(start, r + 0.4, h),
        b = at(end, r + 0.4, h)
      const count = Math.floor(a.distanceTo(b) / 0.53)
      for (let i = 0; i < count; i++) {
        const t = start + ((end - start) * (i + 0.5)) / count
        const centre = at(t, r + 0.4, h)
        const heading = at(t + 0.001, r + 0.4, h).sub(centre)
        const rot = Math.atan2(heading.y, heading.x)
        chairs.push(new T.Matrix4().makeRotationZ(rot).setPosition(centre))
        const shade = (upper ? 0.35 : 0.89 - row * 0.057) * (0.9 + 0.1 * Math.sin(43 * row + 19 * i + s))
        tints.push(new T.Color(shade, shade, shade))
      }
    }
    if (tunnel) {
      const a = at(left, 3, 1.55),
        b = at(left + 0.29, 3, 1.55)
      quad(b, a, a.clone().setZ(3.61), b.clone().setZ(3.61), 0x0b1221, 0x01030a)
      ribbon(left, left + 0.018, 2.985, 1.9, 2.985, 3.64, 0x293c54)
      ribbon(left + 0.272, left + 0.29, 2.985, 1.9, 2.985, 3.64, 0x293c54)
      ribbon(left + 0.042, left + 0.252, 2.985, 1.95, 2.985, 3, 0x182330, 0x070f1b)
      ribbon(left, left + 0.29, 2.99, 3.57, 2.99, 3.68, 0x4d6480)
      ribbon(left + 0.09, left + 0.2, 2.98, 3.38, 2.98, 3.44, 0x83acc3)
    }
  }
  const material = new T.MeshBasicMaterial({ vertexColors: true, clippingPlanes: [cutaway] })
  scene.add(new T.Mesh(finish(), material))
  const mesh = new T.InstancedMesh(seats(), material, chairs.length)
  for (let i = 0; i < chairs.length; i++) {
    mesh.setMatrixAt(i, chairs[i])
    mesh.setColorAt(i, tints[i])
  }
  scene.add(mesh)
}

function scorersTable(scene: T.Scene, cutaway: T.Plane) {
  const panel = canvasTexture(1536, 192, () => {})
  const c = panel.image.getContext('2d')!
  const screen = new T.Mesh(
    new T.PlaneGeometry(6.56, 0.82),
    new T.MeshBasicMaterial({ map: panel, toneMapped: false, clippingPlanes: [cutaway] }),
  )
  screen.rotation.x = Math.PI / 2
  screen.position.set(-9.38, 9.02, 0.52)
  const base = new T.Mesh(
    new T.BoxGeometry(6.68, 0.72, 1.04),
    new T.MeshStandardMaterial({ color: 0x0b1523, clippingPlanes: [cutaway] }),
  )
  base.position.set(-9.38, 9.39, 0.52)
  base.castShadow = true
  scene.add(screen, base)
  let blue = -1,
    coral = -1
  return (scores: number[]) => {
    if (scores[0] === blue && scores[1] === coral) return
    blue = scores[0]
    coral = scores[1]
    c.fillStyle = '#060c18'
    c.fillRect(0, 0, 1536, 192)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    for (let i = 0; i < 2; i++) {
      c.fillStyle = i ? '#fa6553' : '#5c98fb'
      c.fillRect(i ? 1440 : 80, 47, 19, 98)
      c.font = '900 86px sans-serif'
      c.fillText(i ? 'CORAL' : 'BLUE', i ? 1190 : 326, 100)
      c.fillStyle = ivory
      c.font = '900 134px monospace'
      c.fillText(String(scores[i]), i ? 939 : 597, 100)
    }
    crest(c, 768, 94, 87)
    panel.needsUpdate = true
  }
}

export function venue(scene: T.Scene) {
  const apron = new T.Mesh(
    new T.PlaneGeometry(40, 38),
    new T.MeshStandardMaterial({ color: 0x121c29, roughness: 0.94 }),
  )
  apron.position.set(-6, 0, -0.025)
  scene.add(apron, hardwood())
  const cutaway = new T.Plane()
  stands(scene, cutaway)
  const score = scorersTable(scene, cutaway)
  return (camera: T.Vector3, scores: number[]) => {
    // A low orbit may pass through the seats. Open the near side of the
    // bowl only at shallow elevations, leaving the court itself untouched.
    const inward = cutaway.normal.set(-6 - camera.x, -camera.y, 0)
    const slope = (camera.z - 1.3) / Math.max(1, inward.length())
    inward.normalize()
    cutaway.constant = 6 * inward.x + 7.9 + 30 * T.MathUtils.smoothstep(slope, 0.42, 0.8)
    score(scores)
  }
}

// Bake the arena's light banks once. Their highlights track the view on
// varnish, metal and glass without a second render of all six players.
export function arenaLight(renderer: T.WebGLRenderer) {
  const source = new T.Scene()
  source.background = new T.Color(0.37, 0.41, 0.51)
  const box = new T.BoxGeometry()
  const bright = new T.MeshBasicMaterial({ color: new T.Color(11.5, 12, 13) })
  const trim = new T.MeshBasicMaterial({ color: new T.Color(4, 6, 11) })
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8
    for (const [material, depth, z, w, h] of [
      [bright, 8, 5.4, 2.1, 0.48],
      [trim, 10, 2.4, 3.5, 0.24],
    ] as const) {
      const light = new T.Mesh(box, material)
      light.position.set(depth * Math.cos(a), depth * Math.sin(a), z)
      light.rotation.z = a
      light.scale.set(0.18, w, h)
      source.add(light)
    }
  }
  const pm = new T.PMREMGenerator(renderer)
  const reflection = pm.fromScene(source, 0.015).texture
  pm.dispose()
  box.dispose()
  bright.dispose()
  trim.dispose()
  return reflection
}
