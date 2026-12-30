import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { canvasTexture } from '../view'
import { radius } from './physics'

// MLB Official Baseball Rules, appendices 1–3. The simulation fixes the
// centres of the plate and flat rubber. The survey point is the rear tip.
const inch = 0.0254
const foot = 12 * inch
const tip = 8.5 * inch
const rubber = -18.44
const mound = rubber + 21 * inch
const base = 90 * foot
const bag = 18 * inch
const foul = 330 * foot
const screenX = 4.8
const tau = 2 * Math.PI
type Context = CanvasRenderingContext2D

function random(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
}

function circle(c: Context, x: number, y: number, r: number) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
}

// In this frame +u runs up the first-base line and +v up the third-base line.
function baseline(c: Context) {
  c.translate(tip, 0)
  c.rotate((3 * Math.PI) / 4)
}

function infield(c: Context) {
  const dirt = '#b66944'
  const edge = 3 * foot
  c.save()
  baseline(c)
  c.beginPath()
  c.rect(-edge, -edge, 60, 60)
  c.clip()
  c.fillStyle = dirt
  c.save()
  c.beginPath()
  c.rect(-edge, -edge, 60, 60)
  c.rect(edge, edge, base - 2 * edge, base - 2 * edge)
  c.clip('evenodd')
  const center = (tip - mound) / Math.SQRT2
  circle(c, center, center, 95 * foot)
  c.fill()
  c.restore()
  for (const [u, v] of [
    [base, 0],
    [base, base],
    [0, base],
  ]) {
    circle(c, u, v, 13 * foot)
    c.fill()
  }
  c.fillStyle = '#42221975'
  c.fillRect(base - bag, 0, bag + 0.06, bag + 0.06)
  c.fillRect(0, base - bag, bag + 0.06, bag + 0.06)
  c.fillRect(base - bag / 2, base - bag / 2, bag + 0.06, bag + 0.06)
  c.restore()

  // Drag marks follow the outside of the clay. Leave the centre scuffed
  // where the batter pivots and the pitcher pushes off the rubber.
  const rand = random(43)
  for (const [x, r] of [
    [tip, 13 * foot],
    [mound, 9 * foot],
  ]) {
    const clay = c.createRadialGradient(x, 0, 0, x, 0, r)
    clay.addColorStop(0, '#a65c3b')
    clay.addColorStop(0.58, '#c2794e')
    clay.addColorStop(0.92, dirt)
    clay.addColorStop(1, '#a05939')
    circle(c, x, 0, r)
    c.fillStyle = clay
    c.fill()
    for (let i = 0; i < 85; i++) {
      const angle = rand() * tau
      c.beginPath()
      c.arc(x, 0, r * (0.58 + 0.41 * rand()), angle, angle + rand() * 2)
      c.lineWidth = 0.004 + rand() * 0.013
      c.strokeStyle = i % 2 ? '#f9bc7a22' : '#58281914'
      c.stroke()
    }
  }
  for (const [x, y] of [
    [-0.36, -0.82],
    [0.34, -0.82],
    [rubber + 0.22, 0],
    [rubber + 1.27, 0],
  ]) {
    c.save()
    c.translate(x, y)
    c.rotate(x < -1 ? 0.12 : 1.27)
    c.scale(0.46, 0.31)
    const wear = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    wear.addColorStop(0, '#532b1a7a')
    wear.addColorStop(1, '#69381b00')
    c.fillStyle = wear
    c.fillRect(-1, -1, 2, 2)
    for (let i = 0; i < 85; i++) {
      c.fillStyle = i % 2 ? '#5a281c33' : '#fdc68729'
      c.fillRect(rand() + rand() - 1, rand() + rand() - 1, 0.25 * rand(), 0.04)
    }
    c.restore()
  }
}

function chalk(c: Context) {
  const line = 3 * inch
  const box = 3 * foot
  c.fillStyle = c.strokeStyle = '#fff8e7'
  c.lineWidth = line
  for (const side of [-1, 1]) {
    c.save()
    c.scale(1, side)
    c.strokeRect(-box + line / 2, tip + 6 * inch + line / 2, 2 * box - line, 4 * foot - line)
    circle(c, 5, 37 * foot, 2.5 * foot)
    c.stroke()
    baseline(c)
    const start = (box + tip) * Math.SQRT2 - line
    c.fillRect(start, 0, foul - start, line)
    if (side > 0) {
      c.fillRect(base / 2, -3 * foot, base / 2, line)
      c.fillRect(base / 2, -3 * foot, line, 3 * foot)
    }
    c.beginPath()
    c.moveTo(base, -20 * foot)
    c.lineTo(base, -15 * foot)
    c.lineTo(base - 20 * foot, -15 * foot)
    c.lineTo(base - 20 * foot, -20 * foot)
    c.stroke()
    c.restore()
  }
  const catcher = (43 * inch - line) / 2
  const back = tip + 8 * foot - line / 2
  c.beginPath()
  c.moveTo(box, -catcher)
  c.lineTo(back, -catcher)
  c.lineTo(back, catcher)
  c.lineTo(box, catcher)
  c.stroke()

  c.beginPath()
  c.moveTo(tip, 0)
  c.lineTo(0, tip)
  c.lineTo(-tip, tip)
  c.lineTo(-tip, -tip)
  c.lineTo(0, -tip)
  c.closePath()
  c.rect(rubber - 3 * inch, -foot, 6 * inch, 2 * foot)
  c.lineWidth = 0.029
  c.strokeStyle = '#412d2a'
  c.stroke()
  c.fill()
}

function grass(c: Context, wall: T.Vector2[]) {
  c.fillStyle = '#28754b'
  c.fillRect(-130, -85, 155, 170)
  c.save()
  baseline(c)
  const swath = base / 8
  for (let i = -20; i < 36; i += 2) {
    c.fillStyle = '#9ccc6c26'
    c.fillRect(i * swath, -70, swath, 200)
    c.fillStyle = '#072d321f'
    c.fillRect(-70, i * swath, 200, swath)
  }
  c.restore()
  c.beginPath()
  for (const p of wall) c.lineTo(p.x, p.y)
  c.closePath()
  c.lineWidth = 8
  c.strokeStyle = '#965538'
  c.stroke()
  c.lineWidth = 1.2
  c.strokeStyle = '#16152552'
  c.stroke()
  const shadow = c.createLinearGradient(screenX - 0.1, 0, screenX + 0.4, 0)
  shadow.addColorStop(0, '#05152c00')
  shadow.addColorStop(0.2, '#05152c98')
  shadow.addColorStop(1, '#05152c00')
  c.fillStyle = shadow
  c.fillRect(screenX - 0.1, -2.4, 0.5, 4.8)
}

// The playing strip and outfield share edges, never overlapping at z = 0.
// Spend the texels where the camera can get close to chalk and leather.
function ground(scene: T.Scene, wall: T.Vector2[]) {
  const outer = new T.Shape(wall)
  const strip = new T.Shape()
  strip.moveTo(-24, -5)
  strip.lineTo(6, -5)
  strip.lineTo(6, 5)
  strip.lineTo(-24, 5)
  strip.closePath()
  outer.holes.push(strip)
  const grain = document.createElement('canvas')
  grain.width = grain.height = 256
  const ctx = grain.getContext('2d')!
  const pixels = ctx.createImageData(256, 256)
  const rand = random(19)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255 * rand()
    pixels.data[i + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  function surface(shape: T.Shape, left: number, width: number, height: number, scale: number) {
    const map = canvasTexture(width * scale, height * scale, (c) => {
      c.scale(scale, -scale)
      c.translate(-left, -height / 2)
      grass(c, wall)
      infield(c)
      chalk(c)
      // Keep coarse grain at the same world coordinates on both meshes.
      c.fillStyle = c.createPattern(grain, 'repeat')!
      c.globalCompositeOperation = 'overlay'
      for (const density of [12, 120]) {
        c.save()
        c.scale(1 / density, 1 / density)
        c.globalAlpha = density === 12 ? 0.05 : 0.15
        c.fillRect(left * density, (-height * density) / 2, width * density, height * density)
        c.restore()
      }
    })
    const geometry = new T.ShapeGeometry(shape)
    const uv = geometry.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (uv.getX(i) - left) / width, uv.getY(i) / height + 0.5)
    }
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ map, roughness: 0.97 }))
    mesh.receiveShadow = true
    scene.add(mesh)
  }
  surface(outer, -128, 152, 160, 16)
  surface(strip, -25, 32, 12, 120)
}

// Inward-facing panels let the orbit camera look in through the near wall.
function fence(scene: T.Scene) {
  const wall: T.Vector2[] = []
  for (let i = -16; i <= 16; i++) {
    const a = (i * Math.PI) / 64
    const distance = foul + 75 * foot * Math.cos(2 * a)
    wall.push(new T.Vector2(tip - distance * Math.cos(a), distance * Math.sin(a)))
  }
  const corner = foul / Math.SQRT2
  for (const side of [-1, 1]) {
    const pole = new T.Mesh(
      new T.CylinderGeometry(0.09, 0.12, 13, 12).rotateX(Math.PI / 2),
      new T.MeshStandardMaterial({ color: 0xffc82e }),
    )
    pole.position.set(tip - corner, side * corner, 6.5)
    scene.add(pole)
  }
  for (let i = 6; i >= -6; i--) {
    const a = (i * Math.PI) / 24
    wall.push(new T.Vector2(tip + 60 * foot * Math.cos(a), 60 * foot * Math.sin(a)))
  }
  const map = canvasTexture(512, 256, (c) => {
    const pad = c.createLinearGradient(0, 0, 0, 256)
    pad.addColorStop(0, '#284569')
    pad.addColorStop(0.1, '#174364')
    pad.addColorStop(0.86, '#102c45')
    pad.addColorStop(1, '#081528')
    c.fillStyle = pad
    c.fillRect(0, 0, 512, 256)
    for (let x = 0; x < 512; x += 128) {
      c.fillStyle = '#071933'
      c.fillRect(x, 0, 3, 256)
      c.fillStyle = '#325071'
      c.fillRect(x + 3, 0, 2, 248)
    }
    c.fillStyle = '#ffcc64'
    c.fillRect(0, 0, 512, 7)
  })
  map.wrapS = T.RepeatWrapping
  const pos: number[] = [],
    uv: number[] = [],
    index: number[] = []
  let length = 0
  for (let i = 0; i <= wall.length; i++) {
    const p = wall[i % wall.length]
    if (i > 0) {
      length += p.distanceTo(wall[i - 1])
      const j = 2 * i
      index.push(j - 2, j, j + 1, j - 2, j + 1, j - 1)
    }
    pos.push(p.x, p.y, 0, p.x, p.y, p.x < -65 ? 3.3 : 1.42)
    uv.push(length / 4, 0, length / 4, 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setIndex(index)
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.computeVertexNormals()
  scene.add(new T.Mesh(geometry, new T.MeshStandardMaterial({ map, roughness: 0.69 })))
  return wall
}

// Wrap the seats around the diamond in one draw call. The near tiers
// face away from the orbit camera so the pitcher never disappears behind them.
function terraces(scene: T.Scene, wall: T.Vector2[]) {
  const map = canvasTexture(1024, 1024, (c) => {
    const rand = random(308)
    c.fillStyle = '#142135'
    c.fillRect(0, 0, 1024, 1024)
    for (let bank = 0; bank < 2; bank++) {
      const y = bank * 512
      c.fillStyle = '#24334a'
      c.fillRect(0, y + 65, 1024, 440)
      for (let row = 0; row < 11; row++) {
        const level = y + 72 + row * 39
        c.fillStyle = '#435264'
        c.fillRect(0, level, 1024, 3)
        for (let i = 0; i < 32; i++) {
          if (i % 16 < 2) continue
          const x = 32 * i
          c.fillStyle = '#081422'
          c.fillRect(x, level + 10, 32, 29)
          c.fillStyle = ['#204369', '#1f3c5c', '#244c71', '#193857'][Math.floor(rand() * 4)]
          c.fillRect(x + 1, level + 11, 28, 23)
          c.fillStyle = '#53718c'
          c.fillRect(x + 2, level + 9, 26, 3)
        }
      }
      c.fillStyle = '#0b1726'
      c.fillRect(0, y, 1024, 61)
      for (let i = 0; i < 16; i++) {
        c.fillStyle = rand() < 0.18 ? '#537893' : '#233952'
        c.fillRect(i * 64 + 3, y + 8, 56, 27)
      }
      c.fillStyle = '#8aa9bb'
      c.fillRect(0, y + 52, 1024, 3)
      c.fillStyle = '#77a6c7'
      c.fillRect(0, y + 3, 1024, 2)
    }
  })
  map.wrapS = T.RepeatWrapping
  const pos: number[] = [],
    uv: number[] = [],
    index: number[] = []
  let length = 0
  for (let i = 0; i <= wall.length; i++) {
    const p = wall[i % wall.length]
    if (i) {
      length += p.distanceTo(wall[i - 1])
      const j = i * 2
      index.push(j - 2, j, j + 1, j - 2, j + 1, j - 1)
    }
    const outward = new T.Vector2(p.x + 16, p.y).normalize()
    pos.push(p.x, p.y, 0, p.x + outward.x * 19, p.y + outward.y * 19, 12.5)
    uv.push(length / 18, 0, length / 18, 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setIndex(index)
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  scene.add(new T.Mesh(geometry, new T.MeshBasicMaterial({ map })))
}

function backstop(scene: T.Scene) {
  const map = canvasTexture(1024, 768, (c) => {
    c.strokeStyle = '#132540b3'
    c.lineWidth = 1.4
    c.beginPath()
    for (let x = -768; x < 1792; x += 16) {
      c.moveTo(x, 0)
      c.lineTo(x + 768, 768)
      c.moveTo(x, 0)
      c.lineTo(x - 768, 768)
    }
    c.stroke()
    c.strokeStyle = '#172942'
    c.lineWidth = 14
    c.strokeRect(7, 7, 1010, 754)
    c.strokeStyle = '#547191'
    c.lineWidth = 3
    c.strokeRect(4, 4, 1016, 760)
    c.fillStyle = '#172942'
    c.fillRect(0, 726, 1024, 42)
  })
  const screen = new T.Mesh(
    new T.PlaneGeometry(4.8, 3.6).rotateX(Math.PI / 2).rotateZ(-Math.PI / 2),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
  )
  screen.position.set(screenX, 0, 1.8)
  scene.add(screen)
}

export function field(scene: T.Scene): void {
  scene.fog = new T.Fog(0x13233c, 24, 158)
  const wall = fence(scene)
  ground(scene, wall)
  terraces(scene, wall)
  backstop(scene)
  const bases = new T.InstancedMesh(
    new RoundedBoxGeometry(bag, bag, 4 * inch, 2, 0.031),
    new T.MeshStandardMaterial({ color: 0xfffaea, roughness: 0.81 }),
    3,
  )
  // First and third lie entirely inside the diamond, second straddles it.
  const side = (base - bag) / Math.SQRT2
  const diagonal = base / Math.SQRT2
  const transform = new T.Matrix4().makeRotationZ(Math.PI / 4)
  bases.setMatrixAt(0, transform.setPosition(tip - diagonal, side, 2 * inch))
  bases.setMatrixAt(1, transform.setPosition(tip - 2 * diagonal, 0, 2 * inch))
  bases.setMatrixAt(2, transform.setPosition(tip - diagonal, -side, 2 * inch))
  bases.castShadow = bases.receiveShadow = true
  scene.add(bases)
}

export function bat(): T.Group {
  const group = new T.Group()
  const map = canvasTexture(256, 1024, (c) => {
    const rand = random(7)
    c.fillStyle = '#e2a864'
    c.fillRect(0, 0, 256, 1024)
    for (let i = 0; i < 190; i++) {
      const x = rand() * 256,
        y = rand() * 1024
      c.beginPath()
      c.moveTo(x, y)
      c.quadraticCurveTo(x + rand() * 14 - 7, y - 205, x + rand() * 9 - 4, y - 418)
      c.lineWidth = 0.45 + rand() * 2
      c.strokeStyle = i % 3 ? '#86411c24' : '#fff0bb58'
      c.stroke()
    }
    c.fillStyle = '#532a17'
    c.fillRect(0, 363, 256, 8)
    c.fillRect(0, 375, 256, 2)
    c.fillStyle = '#94562c'
    c.fillRect(0, 0, 256, 2)
  })
  const wrap = canvasTexture(128, 512, (c) => {
    c.fillStyle = '#1e2a3c'
    c.fillRect(0, 0, 128, 512)
    for (let y = -32; y < 512; y += 32) {
      c.beginPath()
      c.moveTo(0, y)
      c.lineTo(128, y + 32)
      c.lineWidth = 5
      c.strokeStyle = '#0a1321'
      c.stroke()
      c.lineWidth = 1.5
      c.strokeStyle = '#546275'
      c.stroke()
    }
    c.fillStyle = '#111a29'
    c.fillRect(0, 0, 128, 19)
    c.fillRect(0, 497, 128, 15)
  })
  // Physical height gives uniform grain spacing even around the flared knob.
  function turn(profile: number[][], texture: T.Texture, roughness: number) {
    const points = profile.map(([r, z]) => new T.Vector2(r, z))
    const geo = new T.LatheGeometry(points, 48).rotateX(Math.PI / 2)
    const uv = geo.attributes.uv
    const start = profile[0][1]
    const length = Math.max(...profile.map((p) => p[1])) - start
    for (let i = 0; i < uv.count; i++) uv.setY(i, (geo.attributes.position.getZ(i) - start) / length)
    const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ map: texture, roughness }))
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
  const profile = [
    [0, 0],
    [0.021, 0],
    [0.024, 0.002],
    [0.025, 0.006],
    [0.024, 0.012],
    [0.016, 0.019],
    [0.012, 0.028],
    [0.012, 0.263],
  ]
  for (let i = 0; i <= 14; i++) {
    const t = 0.32 + (0.42 * i) / 14
    profile.push([0.013 + 0.02 * T.MathUtils.smoothstep(t, 0.32, 0.74), 0.86 * t])
  }
  // Rounded rim and shallow end cup, with the lip exactly 860 mm from the knob.
  profile.push(
    [0.033, 0.853],
    [0.032, 0.857],
    [0.029, 0.86],
    [0.024, 0.86],
    [0.021, 0.857],
    [0.017, 0.853],
    [0.009, 0.85],
    [0, 0.849],
  )
  turn(profile, map, 0.36)
  turn(
    [
      [0.012, 0.026],
      [0.0134, 0.029],
      [0.0134, 0.271],
      [0.0125, 0.274],
    ],
    wrap,
    0.78,
  )
  return group
}

export function baseball(): T.Group {
  const map = canvasTexture(1024, 512, (c) => {
    c.fillStyle = '#fff9e8'
    c.fillRect(0, 0, 1024, 512)
    const rand = random(108)
    c.fillStyle = '#75421b14'
    for (let i = 0; i < 28000; i++) c.fillRect(rand() * 1024, rand() * 512, 1.3, 1.3)

    // Sample one continuous seam by arc length in 3D. Correct for longitude
    // compression so all 108 double stitches have the same physical size.
    const path = new T.CatmullRomCurve3(
      Array.from({ length: 216 }, (_, i) => {
        const a = tau * (i / 216 - 0.5)
        return new T.Vector3(
          0.8 * Math.cos(a) + 0.2 * Math.cos(3 * a),
          0.8 * Math.sin(2 * a),
          0.8 * Math.sin(a) - 0.2 * Math.sin(3 * a),
        )
      }),
      true,
    )
    const seam = path.getSpacedPoints(432).map((p, i) => {
      const angle = i === 432 ? Math.PI : Math.atan2(p.z, p.x)
      return new T.Vector2(angle, -Math.asin(p.y))
    })
    c.translate(512, 256)
    c.scale(1024 / tau, 1024 / tau)
    c.beginPath()
    for (const p of seam) c.lineTo(p.x, p.y)
    c.strokeStyle = '#973224'
    c.lineWidth = 0.021
    c.stroke()
    c.lineCap = 'round'
    for (let i = 2; i < 432; i += 4) {
      const p = seam[i],
        d = seam[i + 1].clone().sub(seam[i - 1])
      const scale = Math.cos(p.y)
      for (const x of [p.x, p.x - Math.sign(p.x) * tau]) {
        c.save()
        c.translate(x, p.y)
        c.scale(1 / scale, 1)
        c.rotate(Math.atan2(d.y, d.x * scale))
        c.beginPath()
        c.moveTo(-0.032, -0.068)
        c.lineTo(0.026, 0)
        c.lineTo(-0.032, 0.068)
        c.lineWidth = 0.045
        c.strokeStyle = '#75221986'
        c.stroke()
        c.lineWidth = 0.033
        c.strokeStyle = '#d01622'
        c.stroke()
        c.restore()
      }
    }
  })
  map.wrapS = T.RepeatWrapping
  const ball = new T.Mesh(
    new T.SphereGeometry(radius, 48, 32),
    new T.MeshStandardMaterial({ map, roughness: 0.61, emissive: 0xffed92, emissiveIntensity: 0.09 }),
  )
  ball.castShadow = true
  return new T.Group().add(ball)
}
