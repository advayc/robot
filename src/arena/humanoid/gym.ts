import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { MjData, MjModel } from '@mujoco/mujoco'
import type { Engine } from '../../sim/physics'
import { geometry, flatLine } from '../view'
import { maple, courtWalls } from './court'

export type GymCamera = 'wide' | 'court' | 'close' | 'side' | 'top' | 'grip'
export type G1Visual = { renderedBodies: string[]; visualTriangles: number; glbSha256: string }
export type GymPhysics = { m: MjModel; d: MjData; time: number }
type Player = { prefix: string; name: string }
type Spec = {
  players: Player[]
  ballGeom: string
  hoopBody?: string
  singleShot?: boolean
  sport?: 'badminton'
  equipmentBodies?: string[]
  gymBounds?: [number, number]
  cameraTarget?: [number, number, number]
}

function texture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const t = new T.CanvasTexture(canvas)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 8
  return t
}
function ballSkin() {
  return texture(512, 256, (c) => {
    c.fillStyle = '#d9662b'
    c.fillRect(0, 0, 512, 256)
    for (let y = 4; y < 256; y += 7)
      for (let x = 4; x < 512; x += 7) {
        c.fillStyle = '#f8a36355'
        c.beginPath()
        c.arc(x, y, 1.5, 0, Math.PI * 2)
        c.fill()
      }
    c.strokeStyle = '#34231e'
    c.lineWidth = 5
    for (const x of [0, 128, 256, 384, 512]) {
      c.beginPath()
      c.moveTo(x, 0)
      c.lineTo(x, 256)
      c.stroke()
    }
    c.beginPath()
    c.moveTo(0, 128)
    c.lineTo(512, 128)
    c.stroke()
    for (const dir of [-1, 1]) {
      c.beginPath()
      for (let x = 0; x <= 512; x += 2) {
        const y = 128 + dir * 70 * Math.sin((x / 512) * Math.PI * 2)
        if (x === 0) c.moveTo(x, y)
        else c.lineTo(x, y)
      }
      c.stroke()
    }
  })
}
export async function loadG1Visual(bytes: Uint8Array, spec: G1Visual, part: 'g1' | 'g1-hands' = 'g1') {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
  const digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
  const [links, triangles] = part === 'g1' ? [30, 393270] : [16, 338868]
  if (
    digest !== spec.glbSha256 ||
    spec.renderedBodies.length !== links ||
    spec.visualTriangles !== triangles
  )
    throw new Error('G1 visual asset is incompatible.')
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  return (await loader.parseAsync(new Uint8Array(bytes).buffer, '')).scene
}
// The visual export has an open bezel where the sensor module sits.
// Fit a smoked lens and two recessed cameras in the torso's local frame.
export function addVisor(torso: T.Group) {
  const glass = new T.MeshStandardMaterial({ color: 0x111b2a, metalness: 0.48, roughness: 0.22 })
  const lens = new T.Mesh(new T.SphereGeometry(1, 40, 24), glass)
  lens.position.set(0.006, 0, 0.401)
  lens.scale.set(0.056, 0.052, 0.068)
  torso.add(lens)
  const rim = new T.MeshStandardMaterial({ color: 0x303d4d, roughness: 0.38, metalness: 0.6 })
  const optics = new T.MeshStandardMaterial({ color: 0x132a3f, roughness: 0.12, metalness: 0.8 })
  for (const y of [-0.019, 0.019]) {
    const housing = new T.Mesh(new T.CylinderGeometry(0.007, 0.007, 0.004, 24).rotateZ(Math.PI / 2), rim)
    housing.position.set(0.058, y, 0.396)
    const camera = new T.Mesh(new T.SphereGeometry(0.0053, 20, 12), optics)
    camera.scale.x = 0.42
    camera.position.set(0.06, y, 0.396)
    torso.add(housing, camera)
  }
}

/** The scene is visual only. Every player group and all sports objects are
 * bound to actual MuJoCo positions; no animated prop or synthetic opponent. */
export class HumanoidGym {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(40, 1, 0.015, 100)
  private orbit: OrbitControls
  private bodyGroups = new Map<number, T.Group>()
  private wrists: T.Group[] = []
  private gripTarget = new T.Vector3()
  private ball?: T.Mesh
  private dynamic = new Map<number, T.Mesh>()
  private matrix = new T.Matrix4()
  private net = new T.Group()
  private floor: T.Mesh
  private trace = new T.BufferGeometry()
  private traceCoords = new Float32Array(3 * 500)
  private ntrace = 0
  private lastTrace = -1
  private trail: T.Line
  private cameraMode: GymCamera = 'court'
  private singleShot: boolean
  private sport?: 'badminton'
  private baseTarget: T.Vector3
  private wideTarget: T.Vector3
  private wideDistance: number
  private moving?: { start: number; from: T.Vector3; to: T.Vector3; old: T.Vector3; target: T.Vector3 }
  private userCamera = false
  private dirty = true
  private track = false
  constructor(
    private canvas: HTMLCanvasElement,
    engine: Engine,
    private world: GymPhysics,
    visual: T.Group,
    manifest: G1Visual,
    spec: Spec,
  ) {
    this.singleShot = spec.singleShot === true
    this.sport = spec.sport
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    const pmrem = new T.PMREMGenerator(this.renderer),
      environment = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(environment, 0.03).texture
    this.scene.environmentIntensity = 0.42
    pmrem.dispose()
    environment.dispose()
    this.scene.background = new T.Color(0x253752)
    this.scene.add(new T.HemisphereLight(0xeaf2fa, 0xc5a986, 0.92))
    const key = new T.DirectionalLight(0xfff6e8, 2.26)
    key.position.set(2.2, -4, 5)
    key.target.position.set(0.6, 0, 0)
    key.castShadow = true
    Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.1, far: 14 })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.mapSize.set(1536, 1536)
    key.shadow.normalBias = 0.006
    this.scene.add(key, key.target)
    const fill = new T.DirectionalLight(0xe0edff, 1.12)
    fill.position.set(-2, 2, 4)
    this.scene.add(fill)
    const parts = this.parts(visual, manifest)
    const m = world.m
    for (const [playerIndex, player] of spec.players.entries()) {
      for (const [name, original] of parts) {
        const id = engine.mj_name2id(m, 1, player.prefix + name)
        if (id < 1 || this.bodyGroups.has(id))
          throw new Error('Missing actual G1 body ' + player.prefix + name)
        const group = original.clone(true)
        if (name === 'torso_link') {
          this.bib(group, playerIndex)
          if (this.singleShot) addVisor(group)
        }
        if (this.singleShot && name.endsWith('wrist_yaw_link')) this.wrists.push(group)
        this.bodyGroups.set(id, group)
        this.scene.add(group)
      }
    }
    canvas.dataset.players = String(spec.players.length)
    canvas.dataset.mappedBodies = String(this.bodyGroups.size)
    canvas.dataset.visualTriangles = String(manifest.visualTriangles * spec.players.length)
    const floorId = engine.mj_name2id(m, 5, 'floor')
    if (floorId < 0) throw new Error('Missing actual gym floor.')
    const floorSize = Array.from(m.geom_size.slice(floorId * 3, floorId * 3 + 3) as Float64Array)
    const [x, y] = spec.gymBounds ?? [floorSize[0], floorSize[1]]
    this.floor = new T.Mesh(
      new T.PlaneGeometry(x * 2, y * 2),
      new T.MeshStandardMaterial({
        map: this.sport === 'badminton' ? null : maple(2 * x, 2 * y),
        color: this.sport === 'badminton' ? 0x297467 : 0xffffff,
        roughness: 0.45,
        metalness: 0,
      }),
    )
    this.floor.receiveShadow = true
    this.scene.add(this.floor)
    this.wideTarget = new T.Vector3(this.sport === 'badminton' ? 0 : -Math.min(x * 0.18, 0.8), 0, 0.55)
    this.wideDistance = Math.max(
      4,
      Math.min(
        this.sport === 'badminton' ? 17 : 10.5,
        Math.hypot(x, y) * (this.sport === 'badminton' ? 2.35 : 1.45),
      ),
    )
    courtWalls(this.scene, x, y)
    const hoop = spec.hoopBody ? engine.mj_name2id(m, 1, spec.hoopBody) : -1
    const equipment = new Set((spec.equipmentBodies ?? []).map((n) => engine.mj_name2id(m, 1, n)))
    const ballId = engine.mj_name2id(m, 5, spec.ballGeom)
    if (ballId < 0 || (this.sport !== 'badminton' && hoop < 1) || equipment.has(-1))
      throw new Error('Missing physical sports equipment.')
    for (let i = 0; i < m.ngeom; i++) {
      const body = m.geom_bodyid[i]
      if (i === floorId || this.bodyGroups.has(body)) continue
      // Only actual sports equipment is rendered here. Collision proxies on
      // official robot bodies are already represented by the full CAD meshes.
      const name = engine.mj_id2name(m, 5, i)
      if (i !== ballId && body !== hoop && !equipment.has(body) && !name.startsWith('sports_')) continue
      const size = Array.from(m.geom_size.slice(i * 3, i * 3 + 3) as Float64Array)
      const rgba = Array.from(m.geom_rgba.slice(i * 4, i * 4 + 4) as Float32Array)
      const isBall = i === ballId,
        isBoard = name === 'backboard'
      const badminton = this.sport === 'badminton',
        stringbed = name === 'racket_face',
        net = name === 'net'
      const mesh = new T.Mesh(
        m.geom_type[i] === 7 ? this.meshGeometry(m, i) : geometry(m.geom_type[i], size),
        new T.MeshStandardMaterial({
          color: isBall && !badminton ? 0xffffff : new T.Color(rgba[0], rgba[1], rgba[2]),
          map: isBall && !badminton ? ballSkin() : null,
          roughness: isBall ? 0.84 : isBoard ? 0.18 : 0.36,
          metalness: isBall || isBoard ? 0 : 0.2,
          transparent: isBoard || net || stringbed,
          opacity: net ? 0.12 : stringbed ? 0.36 : isBoard ? 0.65 : 1,
        }),
      )
      if (isBall) this.ball = mesh
      if (isBoard) this.board(mesh, size)
      if (net) this.badmintonNet(mesh, size)
      mesh.castShadow = !isBoard
      mesh.receiveShadow = true
      this.dynamic.set(i, mesh)
      this.scene.add(mesh)
    }
    // Net cords are an explicit visual-only attachment to the actual rim.
    const hp =
      hoop >= 1 ? (world.d.xpos.slice(hoop * 3, hoop * 3 + 3) as Float64Array) : new Float64Array(3)
    const rimId = engine.mj_name2id(m, 5, 'rim_0')
    if (hoop >= 1 && rimId >= 0) {
      const rp = world.d.geom_xpos.slice(rimId * 3, rimId * 3 + 3) as Float64Array
      const radius = Math.hypot(rp[0] - hp[0], rp[1] - hp[1])
      const r = radius || 0.22
      const cords: T.Vector3[] = []
      const loops = [1, 0.89, 0.78, 0.68, 0.61, 0.57]
      const node = (i: number, level: number) => {
        const angle = ((i + level / 2) * Math.PI) / 7
        return new T.Vector3(
          r * loops[level] * Math.cos(angle),
          r * loops[level] * Math.sin(angle),
          -0.052 * level,
        )
      }
      for (let level = 1; level < loops.length; level++) {
        for (let i = 0; i < 14; i++)
          cords.push(node(i, level - 1), node(i, level), node(i, level), node(i + 1, level - 1))
      }
      this.net.add(
        new T.LineSegments(
          new T.BufferGeometry().setFromPoints(cords),
          new T.LineBasicMaterial({ color: 0xf4f0e8 }),
        ),
      )
      if (this.singleShot) {
        const bracket = new T.MeshStandardMaterial({ color: 0xd3530f, metalness: 0.33, roughness: 0.47 })
        const support = new T.Mesh(new T.BoxGeometry(0.35 - r, 0.078, 0.021), bracket)
        support.position.set((0.35 + r) / 2, 0, -0.005)
        const plate = new T.Mesh(new T.BoxGeometry(0.016, 0.123, 0.087), bracket)
        plate.position.set(0.334, 0, -0.012)
        this.net.add(support, plate)
      }
      this.net.position.set(hp[0], hp[1], hp[2])
      this.scene.add(this.net)
      this.basketballPaint(hp[0], hp[1], x, y)
    }
    if (this.sport === 'badminton') this.badmintonPaint()
    this.trace.setAttribute(
      'position',
      new T.BufferAttribute(this.traceCoords, 3).setUsage(T.DynamicDrawUsage),
    )
    this.trace.setDrawRange(0, 0)
    this.trail = new T.Line(
      this.trace,
      new T.LineBasicMaterial({ color: 0xe95f31, opacity: 0.84, transparent: true }),
    )
    this.trail.frustumCulled = false
    this.trail.visible = false
    this.scene.add(this.trail)
    this.baseTarget = new T.Vector3(...(spec.cameraTarget ?? [0.48, 0, this.singleShot ? 0.79 : 0.7]))
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(2.5, -3.7, 2.1)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.copy(this.baseTarget)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.12
    this.orbit.minDistance = this.singleShot ? 0.44 : 1.4
    this.orbit.maxDistance = this.sport === 'badminton' ? 28 : 12
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.045
    this.orbit.addEventListener('start', () => {
      this.moving = undefined
      this.userCamera = true
    })
    this.orbit.addEventListener('change', () => (this.dirty = true))
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    this.sync()
    this.resize()
  }
  private parts(visual: T.Group, manifest: G1Visual) {
    const groups = new Map<string, T.Group>(),
      allowed = new Set(manifest.renderedBodies)
    let triangles = 0
    const adjusted = new Set<T.Material>()
    visual.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      const name = obj.name.split('__')[0]
      if (!allowed.has(name)) throw new Error('Unexpected G1 visual link ' + name)
      if (!groups.has(name)) groups.set(name, new T.Group())
      const mesh = obj.clone()
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3
      for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (adjusted.has(mat)) continue
        if (!(mat instanceof T.MeshStandardMaterial) || !['metal', 'black'].includes(mat.name))
          throw new Error('Unexpected G1 visual material')
        mat.color.setHex(mat.name === 'metal' ? 0xe1e5ea : 0x1c2229)
        mat.metalness = mat.name === 'metal' ? 0.31 : 0.04
        mat.roughness = mat.name === 'metal' ? 0.36 : 0.63
        adjusted.add(mat)
      }
      mesh.castShadow = mesh.receiveShadow = true
      groups.get(name)!.add(mesh)
    })
    if (groups.size !== allowed.size || triangles !== manifest.visualTriangles || adjusted.size !== 2)
      throw new Error('Incomplete official G1 visual model.')
    return groups
  }
  /** Team-color jersey skin and close-fitting number decal on the actual
   * torso CAD. The head/black mechanism remain original and the mesh's
   * material/geometry changes nothing in the physics. */
  private bib(group: T.Group, number: number) {
    const ink = number % 2 ? 0xa34132 : 0x245397
    group.traverse((obj) => {
      if (!(obj instanceof T.Mesh) || obj.name !== 'torso_link__metal') return
      const mat = (obj.material as T.MeshStandardMaterial).clone()
      mat.color.setHex(ink)
      mat.roughness = 0.66
      mat.metalness = 0.03
      obj.material = mat
    })
    const patch = texture(256, 256, (c) => {
      c.clearRect(0, 0, 256, 256)
      c.fillStyle = '#f9f5e7'
      c.font = '750 146px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(String(number + 1).padStart(2, '0'), 128, 135)
      c.font = '650 22px sans-serif'
      c.fillText('ARENA', 128, 40)
    })
    const mat = new T.MeshStandardMaterial({
      map: patch,
      transparent: true,
      roughness: 0.85,
      depthWrite: false,
      side: T.DoubleSide,
    })
    for (const front of [-1, 1]) {
      const x = front === 1 ? 0.0855 : -0.068
      const vert = [x, -0.043, 0.13, x, 0.043, 0.13, x, 0.043, 0.216, x, -0.043, 0.216]
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(vert, 3))
      g.setAttribute(
        'uv',
        new T.Float32BufferAttribute(
          front === 1 ? [0, 0, 1, 0, 1, 1, 0, 1] : [1, 0, 0, 0, 0, 1, 1, 1],
          2,
        ),
      )
      g.setIndex([0, 1, 2, 0, 2, 3])
      g.computeVertexNormals()
      group.add(new T.Mesh(g, mat))
    }
  }
  private meshGeometry(m: MjModel, i: number) {
    const id = m.geom_dataid[i],
      av = m.mesh_vertadr[id] * 3,
      af = m.mesh_faceadr[id] * 3
    const g = new T.BufferGeometry()
    if (id < 0) throw new Error('Missing actual sports mesh')
    g.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        Array.from(m.mesh_vert.slice(av, av + m.mesh_vertnum[id] * 3) as Float32Array),
        3,
      ),
    )
    g.setIndex(Array.from(m.mesh_face.slice(af, af + m.mesh_facenum[id] * 3) as Int32Array))
    g.computeVertexNormals()
    return g
  }
  private badmintonNet(mesh: T.Mesh, size: number[]) {
    const [, y, z] = size
    // Visible woven cords on the physical thin contact volume. The net
    // collider remains a box; no visual-only collision or scoring.
    for (let a = -y; a <= y + 0.001; a += 0.085)
      mesh.add(flatLine([new T.Vector3(0, a, -z), new T.Vector3(0, a, z)], 0xe9eceb, 0.8))
    for (let h = -z; h <= z + 0.001; h += 0.085)
      mesh.add(flatLine([new T.Vector3(0, -y, h), new T.Vector3(0, y, h)], 0xe9eceb, 0.8))
    const tape = new T.Mesh(
      new T.BoxGeometry(0.024, y * 2, 0.037),
      new T.MeshBasicMaterial({ color: 0xffffff }),
    )
    tape.position.z = z - 0.0185
    mesh.add(tape)
  }
  private badmintonPaint() {
    const line = (a: number, b: number, c: number, d: number) => {
      const strip = new T.Mesh(
        new T.PlaneGeometry(Math.hypot(c - a, d - b), 0.04),
        new T.MeshBasicMaterial({ color: 0xffffff }),
      )
      strip.position.set((a + c) / 2, (b + d) / 2, 0.003)
      strip.rotation.z = Math.atan2(d - b, c - a)
      this.scene.add(strip)
    }
    for (const y of [-3.05, -2.59, 2.59, 3.05]) line(-6.7, y, 6.7, y)
    for (const x of [-6.7, -5.94, -1.98, 1.98, 5.94, 6.7]) line(x, -3.05, x, 3.05)
    line(-6.7, 0, -1.98, 0)
    line(1.98, 0, 6.7, 0)
  }
  private basketballPaint(hx: number, hy: number, x: number, y: number) {
    const z = 0.0035,
      white = 0xf8f5e9,
      blue = 0x365d78
    const line = (a: number, b: number, c: number, d: number, color: number, width = 0.022) => {
      const length = Math.hypot(c - a, d - b)
      if (!length) return
      const stripe = new T.Mesh(new T.PlaneGeometry(length, width), new T.MeshBasicMaterial({ color }))
      stripe.position.set((a + c) / 2, (b + d) / 2, z)
      stripe.rotation.z = Math.atan2(d - b, c - a)
      this.scene.add(stripe)
    }
    const extentX = Math.min(x - 0.1, Math.max(hx + 0.5, 2)),
      extentY = Math.min(y - 0.12, 2.6)
    const left = -Math.min(x - 0.1, 3.8)
    line(left, -extentY, extentX, -extentY, white)
    line(extentX, -extentY, extentX, extentY, white)
    line(extentX, extentY, left, extentY, white)
    line(left, extentY, left, -extentY, white)
    const near = hx - 0.75,
      far = hx + 0.48
    const key = new T.Mesh(
      new T.PlaneGeometry(far - near, 0.92),
      new T.MeshBasicMaterial({ color: blue, transparent: true, opacity: 0.22 }),
    )
    key.position.set((near + far) / 2, hy, z - 0.001)
    this.scene.add(key)
    line(near, hy - 0.46, far, hy - 0.46, white)
    line(near, hy + 0.46, far, hy + 0.46, white)
    line(near, hy - 0.46, near, hy + 0.46, white)
    const arc = (cx: number, cy: number, r: number, from: number, to: number) => {
      const stripe = new T.Mesh(
        new T.RingGeometry(r - 0.0095, r + 0.0095, 72, 1, from, to - from),
        new T.MeshBasicMaterial({ color: white }),
      )
      stripe.position.set(cx, cy, z)
      this.scene.add(stripe)
    }
    arc(near, hy, 0.46, Math.PI / 2, (3 * Math.PI) / 2)
    arc(hx, hy, 1.85, Math.PI / 2, (3 * Math.PI) / 2)
    arc(left, 0, 0.65, -Math.PI / 2, Math.PI / 2)
  }
  private board(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size,
      face = -x - 0.001
    for (const [w, h] of [
      [y, z],
      [y * 0.45, z * 0.46],
    ]) {
      mesh.add(
        flatLine(
          [
            [-w, -h],
            [w, -h],
            [w, h],
            [-w, h],
            [-w, -h],
          ].map(([a, b]) => new T.Vector3(face, a, b)),
          0xfafafa,
        ),
      )
    }
  }
  reset() {
    this.ntrace = 0
    this.lastTrace = -1
    this.trace.setDrawRange(0, 0)
    this.sync()
    if (!this.userCamera) this.setCamera(this.cameraMode, false)
  }
  setTrail(on: boolean) {
    this.track = on
    this.trail.visible = on
    this.dirty = true
  }
  sync(record = false) {
    const d = this.world.d,
      p = d.xpos,
      q = d.xquat
    for (const [i, g] of this.bodyGroups) {
      g.position.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])
      g.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
    }
    if (this.cameraMode === 'grip' && !this.userCamera) this.followHands()
    const gp = d.geom_xpos,
      r = d.geom_xmat
    for (const [i, mesh] of this.dynamic) {
      const k = i * 9,
        j = i * 3
      mesh.position.set(gp[j], gp[j + 1], gp[j + 2])
      this.matrix.set(
        r[k],
        r[k + 1],
        r[k + 2],
        0,
        r[k + 3],
        r[k + 4],
        r[k + 5],
        0,
        r[k + 6],
        r[k + 7],
        r[k + 8],
        0,
        0,
        0,
        0,
        1,
      )
      mesh.quaternion.setFromRotationMatrix(this.matrix)
    }
    if (
      record &&
      this.ball &&
      this.track &&
      this.world.time - this.lastTrace >= 0.01 &&
      this.ntrace < 500
    ) {
      const p = this.ball.position
      this.traceCoords.set([p.x, p.y, p.z], this.ntrace * 3)
      this.ntrace++
      this.lastTrace = this.world.time
      this.trace.setDrawRange(0, this.ntrace)
      this.trace.getAttribute('position').needsUpdate = true
    }
    this.dirty = true
  }
  private followHands() {
    const center = this.gripTarget.lerpVectors(this.wrists[0].position, this.wrists[1].position, 0.5)
    center.x += 0.075
    this.camera.position.sub(this.orbit.target).add(center)
    this.orbit.target.copy(center)
  }
  setCamera(mode: GymCamera, animate = true) {
    this.cameraMode = mode
    this.userCamera = false
    if (mode === 'grip' && this.wrists.length === 2) {
      this.moving = undefined
      this.followHands()
      this.camera.position
        .copy(this.orbit.target)
        .addScaledVector(new T.Vector3(0.44, -0.57, 0.13), Math.max(1, 0.98 / this.camera.aspect))
      this.orbit.update()
      this.dirty = true
      return
    }
    const target =
      mode === 'wide'
        ? this.wideTarget.clone()
        : mode === 'close'
          ? new T.Vector3(
              this.sport === 'badminton' ? -2.12 : this.singleShot ? 0.24 : 0.1,
              0,
              this.singleShot ? 1.01 : 0.86,
            )
          : this.baseTarget.clone()
    const offset =
      mode === 'wide'
        ? new T.Vector3(1.4, -this.wideDistance, this.wideDistance * 0.55)
        : mode === 'close'
          ? this.singleShot
            ? new T.Vector3(0.62, -1.12, 0.25)
            : new T.Vector3(1.55, -1.9, 0.68)
          : mode === 'side'
            ? new T.Vector3(0.15, -3.5, 0.55)
            : mode === 'top'
              ? new T.Vector3(0, -0.01, this.sport === 'badminton' ? 17 : 4.7)
              : this.sport === 'badminton'
                ? new T.Vector3(1.2, -7.8, 3.2)
                : this.singleShot
                  ? new T.Vector3(1.28, -2.55, 0.68)
                  : new T.Vector3(2, -3.8, 1.55)
    const to = target
      .clone()
      .addScaledVector(offset, Math.max(1, (this.singleShot ? 0.9 : 1.1) / this.camera.aspect))
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.moving = {
        start: performance.now(),
        from: this.camera.position.clone(),
        to,
        target,
        old: this.orbit.target.clone(),
      }
    else {
      this.moving = undefined
      this.camera.position.copy(to)
      this.orbit.target.copy(target)
      this.orbit.update()
    }
    this.dirty = true
  }
  setPerformanceView(enabled: boolean) {
    // Visual quality only: model, solver, physical ticks and CAD bodies stay unchanged.
    this.renderer.shadowMap.enabled = !enabled
    this.dirty = true
  }
  private resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (!this.userCamera) this.setCamera(this.cameraMode, false)
    this.dirty = true
  }
  render(now: number) {
    if (this.moving) {
      const m = this.moving,
        t = Math.min(1, (now - m.start) / 650),
        a = t * t * (3 - 2 * t)
      this.camera.position.lerpVectors(m.from, m.to, a)
      this.orbit.target.lerpVectors(m.old, m.target, a)
      if (t === 1) this.moving = undefined
      this.dirty = true
    }
    this.orbit.update()
    if (this.dirty) {
      this.renderer.render(this.scene, this.camera)
      this.dirty = false
    }
  }
}
