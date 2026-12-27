import * as T from 'three'
import { canvasTexture } from '../view'
import { benches, halfLength, halfWidth } from './court'

type Point = [number, number, number]

// Static lighting for the spectator bowl. Local X follows the boards, +Y
// points up the steps. All the seats, aisle lights and structure in one bank
// are drawn together, outside the players' real-time shadow pass.
class Terrace {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private color = new T.Color()
  private light = 1

  face(a: Point, b: Point, c: Point, d: Point, bottom: number, top = bottom) {
    const i = this.positions.length / 3
    this.positions.push(...a, ...b, ...c, ...d)
    this.color
      .setHex(bottom)
      .multiplyScalar(this.light)
      .toArray(this.colors, i * 3)
    this.color.toArray(this.colors, i * 3 + 3)
    this.color
      .setHex(top)
      .multiplyScalar(this.light)
      .toArray(this.colors, i * 3 + 6)
    this.color.toArray(this.colors, i * 3 + 9)
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  front(x: number, y: number, z: number, width: number, height: number, bottom: number, top = bottom) {
    const l = x - width / 2,
      r = x + width / 2
    this.face([l, y, z], [r, y, z], [r, y, z + height], [l, y, z + height], bottom, top)
  }

  // Continue the raked deck into the corners on a 45 degree mitre.
  step(end: number, y: number, z: number, run: number, rise: number) {
    const edge = end + y
    this.front(0, y, z - rise, edge * 2, rise, 0x070d16, 0x101a25)
    this.face(
      [-edge, y, z],
      [edge, y, z],
      [edge + run, y + run, z],
      [-edge - run, y + run, z],
      0x1b2836,
      0x080e19,
    )
  }

  seat(x: number, y: number, z: number, shade: number, upper: boolean) {
    const lip = upper ? 0x223345 : [0x486478, 0x3b566a, 0x324b65, 0x2c4a60][shade]
    const back = upper ? 0x0e1929 : [0x1d344a, 0x183047, 0x152941, 0x132940][shade]
    const dark = upper ? 0x070e17 : 0x08111e
    // Curved corners and a narrow ridge of reflected light on each shell.
    const edge = (s: number, dx: number, dy: number, dz: number): Point => [x + s * dx, y + dy, z + dz]
    const strip = (
      a: number,
      b: number,
      c: number,
      d: number,
      e: number,
      f: number,
      low: number,
      high: number,
    ) => this.face(edge(-1, a, b, c), edge(1, a, b, c), edge(1, d, e, f), edge(-1, d, e, f), low, high)
    strip(0.19, 0.46, 0.32, 0.216, 0.53, 0.76, dark, back)
    strip(0.216, 0.53, 0.76, 0.18, 0.54, 0.81, back, lip)
    strip(0.18, 0.54, 0.81, 0.18, 0.59, 0.805, lip, back)
    strip(0.204, 0.12, 0.407, 0.2, 0.505, 0.395, back, dark)
    strip(0.193, 0.126, 0.34, 0.204, 0.12, 0.407, dark, lip)
    for (const s of [-1, 1]) {
      this.face(
        edge(s, 0.19, 0.46, 0.32),
        edge(s, 0.19, 0.52, 0.32),
        edge(s, 0.18, 0.59, 0.805),
        edge(s, 0.216, 0.53, 0.76),
        dark,
        back,
      )
      this.face(
        edge(s, 0.193, 0.126, 0.34),
        edge(s, 0.19, 0.48, 0.34),
        edge(s, 0.2, 0.505, 0.395),
        edge(s, 0.204, 0.12, 0.407),
        dark,
        back,
      )
      this.front(x + s * 0.14, y + 0.32, z, 0.043, 0.355, 0x070c15, 0x16202e)
    }
  }

  aisle(x: number, start: number, base: number, rows: number) {
    for (let i = 0; i < rows * 2 - 1; i++) {
      const y = start + i * 0.39 - 0.005,
        z = base + i * 0.18 + 0.004
      this.front(x, y, z - 0.18, 1.12, 0.18, 0x111a23, 0x213245)
      this.front(x, y - 0.003, z - 0.024, 1.12, 0.024, 0x2a3946)
      this.face(
        [x - 0.56, y, z],
        [x + 0.56, y, z],
        [x + 0.56, y + 0.39, z],
        [x - 0.56, y + 0.39, z],
        0x233448,
        0x0d1722,
      )
      if (i % 2 === 0)
        for (const s of [-1, 1]) {
          this.front(x + s * 0.43, y - 0.006, z - 0.108, 0.103, 0.04, 0x8c6d46, 0xf4c892)
        }
    }
    for (const s of [-1, 1]) {
      const u = x + s * 0.535
      const end = start + rows * 0.78,
        top = base + rows * 0.36
      for (let i = 0; i <= rows; i++)
        this.front(u, start + i * 0.78, base + i * 0.36 - 0.18, 0.039, 1.02, 0x172534, 0x50616f)
      for (const h of [0.48, 0.84]) {
        this.face(
          [u, start, base + h - 0.04],
          [u, end, top + h - 0.04],
          [u, end, top + h],
          [u, start, base + h],
          0x1b2732,
          0x516574,
        )
        this.face(
          [u - 0.022, start, base + h],
          [u + 0.022, start, base + h],
          [u + 0.022, end, top + h],
          [u - 0.022, end, top + h],
          0x687a85,
          0x354553,
        )
      }
    }
  }

  section(end: number, aisles: number[], upper: boolean) {
    const rows = upper ? 6 : 5
    const start = upper ? 5.62 : 0.84,
      base = upper ? 4.16 : 0.35
    for (let i = 0; i < rows; i++) {
      const y = start + i * 0.78,
        z = base + i * 0.36
      this.step(end, y, z, 0.78, 0.36)
      const count = Math.floor((end + y - 0.18) / 0.5)
      for (let j = -count; j <= count; j++) {
        const x = j * 0.5
        if (aisles.some((a) => Math.abs(x - a) < 0.8)) continue
        // Seats under the balcony and near the corners catch less light.
        const shade = Math.floor(2 + 1.98 * Math.sin(93 * (x + 26.1 * i)) * Math.cos(7.21 * x - 3.76 * i))
        this.light = (upper ? 0.7 : 1.1) * (1 - 0.14 * i) * (0.74 + 0.26 * Math.cos(x * 0.95))
        this.seat(x, y, z, shade, upper)
        this.light = 1
      }
    }
    this.light = upper ? 0.46 : 0.84
    for (const x of aisles) this.aisle(x, start, base, rows)
    this.light = 1
  }

  build(end: number) {
    const aisles = end === halfLength ? [-9.5, -4, 4, 9.5] : [-3, 3]
    this.step(end, 0, 0, 0.84, 0.04)
    this.section(end, aisles, false)
    this.step(end, 4.74, 1.79, 2.26, 0)
    this.step(end, 4.5, 4.1, 1.12, 0.04)
    this.section(end, aisles, true)

    // Concourse entries below a projecting balcony with guard rails.
    this.front(0, 7, 1.78, 2 * (end + 7), 2.36, 0x0d1724, 0x040811)
    for (let x = -Math.floor(end + 6); x <= end + 6; x += 0.5) {
      if (aisles.every((a) => Math.abs(a - x) > 1))
        this.front(x, 6.9, 1.8, 0.065, 2.2, 0x162332, 0x0b131f)
    }
    for (const x of aisles) {
      this.front(x, 6.99, 1.78, 1.75, 2.18, 0x0d1927, 0x192e41)
      this.front(x, 6.98, 3.08, 0.68, 0.046, 0x698c9a, 0xa9c9d4)
      for (const s of [-1, 1]) {
        const u = x + s * 0.88
        this.face([u, 5.52, 1.78], [u, 7, 1.78], [u, 7, 3.88], [u, 5.52, 3.88], 0x0c1927, 0x1c3143)
        this.front(u, 5.52, 1.78, 0.12, 2.1, 0x152131, 0x101928)
        this.front(u, 5.51, 2.0, 0.032, 1.12, 0x102031, 0x3a5e70)
      }
    }
    const edge = end + 4.5
    this.front(0, 4.5, 3.65, 2 * edge, 0.45, 0x1c3140, 0x0b1523)
    this.front(0, 4.49, 4.06, 2 * edge, 0.04, 0x2c4356)
    this.front(0, 4.51, 3.59, 2 * edge, 0.06, 0x09101e)
    for (let x = -Math.floor(edge / 2) * 2; x < edge - 1; x += 2) {
      this.front(x + 1, 4.5, 4.1, 0.04, 0.87, 0x263647, 0x435462)
      this.front(x, 4.47, 3.71, 1.965, 0.037, 0x214456, 0x427585)
      this.front(x, 4.53, 3.5, 1.76, 0.1, 0x09111c, 0x193347)
      this.front(x, 4.52, 3.52, 1.68, 0.026, 0x63879a, 0x8daab6)
    }
    for (const z of [4.48, 4.93]) this.front(0, 4.475, z, 2 * edge, 0.048, 0x223241, 0x586a77)
    this.front(0, 10.3, 5.92, 2 * (end + 10.3), 6, 0x0c1623, 0x060d17)
    for (let x = -Math.floor(end + 10); x <= end + 10; x += 1.5) {
      this.front(x, 10.28, 6, 0.12, 6, 0x121d28, 0x080f18)
      this.front(x, 9.85, 7.45, 1.28, 0.045, 0x496577, 0x758e9c)
    }

    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geometry.setIndex(this.indices)
    return new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true, toneMapped: false }),
    )
  }
}

// Padded, slightly raked courtside barriers. A fine sweeping line print
// across the face keeps the silhouette of a white shuttle easy to read.
function padding(end: number) {
  const map = canvasTexture(1536, 192, (c) => {
    const gradient = c.createLinearGradient(0, 0, 0, 192)
    gradient.addColorStop(0, '#245569')
    gradient.addColorStop(0.15, '#163a50')
    gradient.addColorStop(0.83, '#0b2339')
    gradient.addColorStop(1, '#030d18')
    c.fillStyle = gradient
    c.fillRect(0, 0, 1536, 192)
    for (let i = 0; i < 24; i++) {
      c.strokeStyle = i === 0 ? '#4a9ba0a3' : '#41939d53'
      c.lineWidth = i === 0 ? 5 : 2
      c.beginPath()
      c.moveTo(0, 126 + i * 3)
      c.bezierCurveTo(496, 196 + i * 12, 990, -40 + i * 4, 1536, 126 + i * 3)
      c.stroke()
    }
    c.fillStyle = '#7798a7'
    c.fillRect(0, 0, 1536, 2)
    c.fillStyle = '#04101f'
    c.fillRect(0, 183, 1536, 9)
    for (let x = 0; x < 1536; x += 512) {
      c.fillStyle = '#061627'
      c.fillRect(x, 0, 4, 192)
      c.fillStyle = '#89bcce3d'
      c.fillRect(x + 4, 0, 2, 192)
    }
  })
  map.wrapS = T.RepeatWrapping
  map.repeat.set(Math.round(end / 3), 1)
  const panels = Math.round(end / 3) * 3
  const shape = new T.PlaneGeometry(end * 2, 0.82, panels)
  // Meet the adjoining panel at the upper edge as the boards lean out.
  shape.attributes.position.setX(0, -end - 0.106)
  shape.attributes.position.setX(panels, end + 0.106)
  const panel = new T.Mesh(shape, new T.MeshBasicMaterial({ map, toneMapped: false }))
  panel.rotation.x = Math.PI / 2 - 0.13
  panel.position.set(0, 0.053, 0.405)
  return panel
}

// A small translucent falloff around each under-balcony strip avoids
// extra lights or a full-screen bloom pass in the fast rally cameras.
function balconyLights(end: number) {
  const map = canvasTexture(256, 256, (ctx) => {
    const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
    glow.addColorStop(0, '#9cdeff38')
    glow.addColorStop(0.48, '#659eda17')
    glow.addColorStop(1, '#29537500')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#adcbdb15'
    ctx.filter = 'blur(9px)'
    ctx.fillRect(18, 108, 220, 40)
    ctx.filter = 'none'
  })
  const count = Math.floor((end + 4.5) / 2) * 2 + 1
  map.wrapS = T.RepeatWrapping
  map.repeat.set(count, 1)
  const mesh = new T.Mesh(
    new T.PlaneGeometry(2 * count, 1.9),
    new T.MeshBasicMaterial({
      map,
      toneMapped: false,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  mesh.rotation.x = Math.PI / 2
  mesh.position.set(0, 4.43, 3.53)
  return mesh
}

export function addVenue(scene: T.Scene) {
  const sections: { group: T.Group; normal: T.Vector3 }[] = []
  for (const end of [halfWidth, halfLength]) {
    const lateral = end === halfLength
    const bank = new T.Group()
    bank.add(new Terrace().build(end), padding(end), balconyLights(end))
    for (const s of [-1, 1]) {
      const group = s === 1 ? bank : bank.clone()
      if (lateral && s === 1) group.add(benches())
      const normal = lateral ? new T.Vector3(s, 0, 0) : new T.Vector3(0, s, 0)
      group.rotation.z = lateral ? (-s * Math.PI) / 2 : s === 1 ? 0 : Math.PI
      group.position.set(0.5, 1, 0).addScaledVector(normal, lateral ? halfWidth : halfLength)
      scene.add(group)
      sections.push({ group, normal })
    }
  }
  // A broadcast camera can sit inside a stand. Make only the near bank
  // disappear when passing through it, including its equipment.
  return (eye: T.Vector3) => {
    for (const { group, normal } of sections) group.visible = eye.dot(normal) < group.position.dot(normal)
  }
}
