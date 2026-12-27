import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** These are render meshes only. The pinned native/WASM convex hulls, rim
 * capsules, mass, inertia, contacts and solver poses are completely unchanged.
 * All details are constructed in the *compiled geom's* local frame. */
// Keep the complete high incoming feed and player feet visible in the
// wide camera. Court and Player stay closer to the hand and net.
export const COURT_CAMERA = { position: [-3.8, -5.4, 3.4], target: [0.6, 0.9, 2] } as const

const material = (color: number, roughness = 0.78, metalness = 0) =>
  new T.MeshStandardMaterial({ color, roughness, metalness })

export type SkirtEnvelope = {
  lowerZ: number
  upperZ: number
  lowerRadius: number
  upperRadius: number
}

/** The pinned mesh is a 20-sided, two-ring convex contact envelope. Derive
 * both rings from the actual compiled mesh, not from guessed local offsets. */
export function skirtEnvelope(vertices: number[]): SkirtEnvelope {
  if (vertices.length < 12 || vertices.length % 3 !== 0 || !vertices.every(Number.isFinite))
    throw Error('Missing real shuttle envelope vertices')
  const z = vertices.filter((_, i) => i % 3 === 2)
  const lowerZ = Math.min(...z),
    upperZ = Math.max(...z)
  const lower: number[] = [],
    upper: number[] = []
  for (let i = 0; i < vertices.length; i += 3) {
    const r = Math.hypot(vertices[i], vertices[i + 1])
    if (Math.abs(vertices[i + 2] - lowerZ) < 1e-6) lower.push(r)
    else if (Math.abs(vertices[i + 2] - upperZ) < 1e-6) upper.push(r)
    else throw Error('Unexpected shuttle contact envelope')
  }
  if (lower.length !== 20 || upper.length !== 20 || upperZ <= lowerZ)
    throw Error('Unexpected two-ring shuttle contact envelope')
  const lowerRadius = Math.min(...lower),
    upperRadius = Math.min(...upper)
  if (
    upperRadius <= lowerRadius ||
    Math.max(...lower) - lowerRadius > 1e-6 ||
    Math.max(...upper) - upperRadius > 1e-6
  )
    throw Error('Unexpected shuttle contact ring radii')
  return { lowerZ, upperZ, lowerRadius, upperRadius }
}

function mesh(geometry: T.BufferGeometry, material: T.Material) {
  const m = new T.Mesh(geometry, material)
  m.castShadow = true
  m.receiveShadow = true
  return m
}

function merge(parts: T.BufferGeometry[]) {
  const combined = mergeGeometries(parts)
  parts.forEach((p) => p.dispose())
  if (!combined) throw Error('Could not combine equipment geometry')
  return combined
}

class Ellipse extends T.Curve<T.Vector3> {
  constructor(
    private a: number,
    private b: number,
    private x: number,
  ) {
    super()
  }
  getPoint(t: number, v = new T.Vector3()) {
    const a = t * 2 * Math.PI
    return v.set(this.x, this.a * Math.cos(a), this.b * Math.sin(a))
  }
}

/** Open, woven visual stringbed and smooth carbon frame. The full face is
 * still a solid convex collision slab; these meshes are not colliders. The
 * slightly inset smooth rim is inside the original 24 capsule sweep. */
export function racketHead(size: number[], rimRadius: number) {
  const [halfThickness, a, b] = size
  if (!(halfThickness > 0 && a > 0 && b > 0 && rimRadius > 0)) throw Error('Invalid racket face geometry')
  const group = new T.Group()
  const frame = mesh(
    new T.TubeGeometry(new Ellipse(a, b, 0), 96, rimRadius * 0.8, 10, true),
    material(0x233d50, 0.39, 0.32),
  )
  frame.name = 'visual-carbon-frame'
  group.add(frame)
  for (const sign of [-1, 1]) {
    const badge = mesh(
      new T.TubeGeometry(new Ellipse(a, b, sign * rimRadius * 0.72), 96, rimRadius * 0.135, 5, true),
      material(0xf07b40, 0.46, 0.12),
    )
    badge.name = 'visual-frame-trim'
    group.add(badge)
  }

  const strings: T.BufferGeometry[] = []
  const yAxis = new T.Vector3(0, 1, 0)
  const radius = Math.min(0.00036, halfThickness * 0.14)
  // 22 mains and 21 crosses; each end sits in the actual elliptical rim.
  const segment = (start: T.Vector3, end: T.Vector3) => {
    const delta = end.clone().sub(start)
    const g = new T.CylinderGeometry(radius, radius, delta.length(), 6, 1, true)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(yAxis, delta.normalize()))
    const center = start.clone().add(end).multiplyScalar(0.5)
    g.translate(center.x, center.y, center.z)
    strings.push(g)
  }
  const A = a * 0.982,
    B = b * 0.982,
    weave = Math.min(0.00042, halfThickness * 0.2)
  for (let i = 1; i <= 22; i++) {
    const y = A * ((2 * i) / 23 - 1),
      z = B * Math.sqrt(1 - (y / A) ** 2)
    segment(new T.Vector3(weave, y, -z), new T.Vector3(weave, y, z))
  }
  for (let i = 1; i <= 21; i++) {
    const z = B * ((2 * i) / 22 - 1),
      y = A * Math.sqrt(1 - (z / B) ** 2)
    segment(new T.Vector3(-weave, -y, z), new T.Vector3(-weave, y, z))
  }
  const woven = mesh(merge(strings), material(0xe8e9df, 0.68))
  woven.name = 'visual-43-strings'
  group.add(woven)
  return group
}

/** A recognizable sixteen-feather shuttle: individual tapered
 * feather vanes, quills, binding threads and a cork collar.
 * The broad end is genuinely open. All visible details stay inside the
 * 20-sided convex contact envelope (minimum inradius cos(pi/20)). */
export function shuttleFeathers(vertices: number[]) {
  const { lowerZ, upperZ, lowerRadius, upperRadius } = skirtEnvelope(vertices)
  const span = upperZ - lowerZ
  const group = new T.Group()
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const quills: T.BufferGeometry[] = []
  const radial = (t: number) => lowerRadius + (upperRadius - lowerRadius) * t
  const point = (t: number, angle: number, r: number) =>
    new T.Vector3(r * Math.cos(angle), r * Math.sin(angle), lowerZ + span * t)
  // Keep the feather surface within the collision polygon's apothem, not
  // merely its circumcircle. Slight inset also separates vane overlaps.
  const inset = Math.cos(Math.PI / 20) - 0.012
  const layers = 40,
    across = 12
  for (let i = 0; i < 16; i++) {
    const angle = (i * 2 * Math.PI) / 16
    const center = (t: number) => angle + 0.12 * t
    const base = positions.length / 3
    for (let j = 0; j <= layers; j++) {
      const s = j / layers
      // Narrow bases and rounded wide tips, with a little exposed quill.
      const t = 0.32 + 0.68 * s
      const width = 0.231 * Math.min(1, 0.18 + s * 4.4)
      for (let k = 0; k <= across; k++) {
        const arc = Math.PI * (k / across - 0.5)
        const v = Math.sin(arc)
        const tip = Math.pow(s, 6) * (1 - Math.cos(arc)) * 0.078
        // Angle the barbs out towards the tip on either side of the shaft.
        const u = t - tip + 0.044 * Math.abs(v) * Math.sin(Math.PI * s)
        const r = radial(u) * inset - 0.001 * (v * v + 0.45 * v) - (v === 0 ? 0 : 0.00044)
        const p = point(u, center(u) + v * width, r)
        positions.push(p.x, p.y, p.z)
        const light = (0.76 + 0.22 * s - 0.078 * v) * (v === 0 ? 1.06 : j % 2 ? 0.83 : 0.99)
        colors.push(light, light * 0.98, light * 0.925)
      }
      if (j === layers) continue
      for (let k = 0; k < across; k++) {
        const n = base + j * (across + 1) + k
        indices.push(n, n + 1, n + across + 1, n + 1, n + across + 2, n + across + 1)
      }
    }
    const points = Array.from({ length: 8 }, (_, j) => {
      const t = 0.025 + (j * 0.95) / 7
      return point(t, center(t), radial(t) * inset - 0.00042)
    })
    const curve = new T.CatmullRomCurve3(points)
    quills.push(new T.TubeGeometry(curve, 12, 0.00035, 5, false))
  }
  const vanes = new T.BufferGeometry()
  vanes.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  vanes.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  vanes.setIndex(indices)
  vanes.computeVertexNormals()
  const feathers = mesh(
    vanes,
    new T.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x495251,
      roughness: 0.92,
      side: T.DoubleSide,
    }),
  )
  feathers.name = 'visual-16-feather-vanes'
  group.add(feathers)
  const sticks = mesh(merge(quills), material(0xe6d9b9, 0.83))
  sticks.name = 'visual-16-quills'
  group.add(sticks)
  // The narrow closed end joins the physical cork; the broad end is open.
  const collar = mesh(
    new T.CylinderGeometry(lowerRadius * 0.963, lowerRadius * 0.963, 0.0011, 48).rotateX(Math.PI / 2),
    material(0xd4c8a8),
  )
  collar.position.z = lowerZ + 0.0006
  collar.name = 'visual-cork-collar'
  group.add(collar)
  for (const t of [0.16, 0.29]) {
    const thread = mesh(new T.TorusGeometry(radial(t) * 0.947, 0.00043, 6, 64), material(0xd1c3a1, 0.85))
    thread.position.z = lowerZ + span * t
    thread.name = 'visual-binding-thread'
    group.add(thread)
  }
  return group
}

export function cork(radius: number) {
  const leather = new T.MeshStandardMaterial({ color: 0xfffbf1, emissive: 0x464948, roughness: 0.92 })
  const cap = new T.Mesh(
    new T.SphereGeometry(radius, 40, 18, 0, 2 * Math.PI, Math.PI / 2, Math.PI / 2).rotateX(Math.PI / 2),
    leather,
  )
  const collar = (z: number, length: number, material: T.Material) => {
    const band = new T.Mesh(
      new T.CylinderGeometry(radius, radius, length, 40).rotateX(Math.PI / 2),
      material,
    )
    band.position.z = z
    cap.add(band)
  }
  collar(0.003, 0.006, leather)
  collar(0.008, 0.004, new T.MeshStandardMaterial({ color: 0x115543, roughness: 0.55 }))
  collar(0.011, 0.002, leather)
  return cap
}
