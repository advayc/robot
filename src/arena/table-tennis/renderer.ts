import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { loadG1Visual, type G1Visual } from '../humanoid/gym'
import { geometry } from '../view'
import { type Frame, type GeomMeta, type RenderMeta } from './contract'
export type TableCamera = 'wide' | 'table' | 'player' | 'top'
function mat(color: number, roughness = 0.65, metalness = 0) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}
function maple() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 1024
  const x = c.getContext('2d')!
  const colors = ['#d4b68d', '#d7bb96', '#d0ae82', '#cdaa7f', '#dfc39b', '#ceb08a']
  for (let y = 0; y < 1024; y += 16)
    for (let i = -160; i < 1024; i += 160) {
      const o = ((y / 16) % 3) * 54
      x.fillStyle = colors[(i + 160 + y * 3) % colors.length]
      x.fillRect(i + o, y, 159.5, 15.8)
      x.fillStyle = '#94774a28'
      x.fillRect(i + o + 3, y + 5, 154, 0.7)
    }
  const t = new T.CanvasTexture(c)
  t.colorSpace = T.SRGBColorSpace
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.repeat.set(4, 5)
  t.anisotropy = 8
  return t
}
function physicalGeometry(g: GeomMeta) {
  if (g.type !== 7) return geometry(g.type, g.size)
  if (!g.vertices?.length || !g.faces?.length) throw Error('Missing actual finger geometry')
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(g.vertices, 3))
  geo.setIndex(g.faces)
  geo.computeVertexNormals()
  return geo
}
/** Full licensed robot CAD body; fingers/palms use the actual new physical
 * articulated model mesh/box geometry and independently measured poses. */
export class TableTennisView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(40, 1, 0.015, 100)
  private orbit: OrbitControls
  private bodyGroups = new Map<number, T.Group>()
  private dynamic = new Map<number, T.Mesh>()
  private matrix = new T.Matrix4()
  private trailGeo = new T.BufferGeometry()
  private trailBuffer = new Float32Array(3 * 240)
  private trail: T.Line
  private trailN = 0
  private ballId = -1
  private observer: ResizeObserver
  private lastTime = -1
  private drawDirty = true
  private cameraMove?: {
    from: T.Vector3
    to: T.Vector3
    fromTarget: T.Vector3
    toTarget: T.Vector3
    start: number
  }
  private tracking = false
  private floorTexture?: T.Texture
  static async create(
    canvas: HTMLCanvasElement,
    meta: RenderMeta,
    bytes: Uint8Array,
    manifest: G1Visual,
  ) {
    return new TableTennisView(canvas, meta, await loadG1Visual(bytes, manifest), manifest)
  }
  private constructor(
    private canvas: HTMLCanvasElement,
    meta: RenderMeta,
    visual: T.Group,
    manifest: G1Visual,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.scene.background = new T.Color('#a6adb2')
    const pmrem = new T.PMREMGenerator(this.renderer),
      env = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(env, 0.04).texture
    this.scene.environmentIntensity = 0.43
    env.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xf2f6ff, 0xbe9b77, 1.2))
    const key = new T.DirectionalLight(0xffedda, 2.65)
    key.position.set(4, -2, 6)
    key.target.position.set(0, 1.5, 0.25)
    key.castShadow = true
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 15 })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.mapSize.set(1536, 1536)
    key.shadow.normalBias = 0.006
    this.scene.add(key, key.target)
    const fill = new T.DirectionalLight(0xe5efff, 1.2)
    fill.position.set(-3, 4, 4)
    this.scene.add(fill)
    const names = new Map(meta.bodies.map((b) => [b.name, b.id]))
    const visualGroups = new Map<string, T.Group>()
    let tris = 0
    const seen = new Set<string>()
    visual.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      const name = obj.name.split('__')[0]
      seen.add(name)
      tris += (obj.geometry.index?.count ?? obj.geometry.attributes.position.count) / 3
      if (name.endsWith('wrist_yaw_link')) return // old rigid rubber-hand geometry must not be rendered
      if (!visualGroups.has(name)) visualGroups.set(name, new T.Group())
      const mesh = obj.clone()
      const convert = (m: T.Material) => {
        const q = m.clone() as T.MeshStandardMaterial
        q.color.setHex(m.name === 'metal' ? 0xbfc5ca : 0x262b31)
        q.roughness = m.name === 'metal' ? 0.38 : 0.65
        q.metalness = m.name === 'metal' ? 0.52 : 0.05
        if (name === 'torso_link' && m.name === 'metal') {
          q.color.setHex(0x254c74)
          q.roughness = 0.68
          q.metalness = 0.03
        }
        return q
      }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
      mesh.castShadow = mesh.receiveShadow = true
      visualGroups.get(name)!.add(mesh)
    })
    if (seen.size !== manifest.renderedBodies.length || tris !== manifest.visualTriangles)
      throw Error('Official body visual does not match pinned source')
    for (const [name, group] of visualGroups) {
      const id = names.get(name)
      if (!id) throw Error('Missing actual robot body ' + name)
      this.bodyGroups.set(id, group)
      this.scene.add(group)
    }
    let palmCount = 0,
      fingerCount = 0
    for (const g of meta.geoms) {
      const hand = /^(left|right)_(articulated_palm|hand_)/.test(g.name),
        floor = g.name === 'floor',
        isNet = g.name === 'table_net',
        ball = g.name === 'table_tennis_ball'
      if (hand) {
        if (g.name.includes('articulated_palm')) palmCount++
        else fingerCount++
      }
      const color = new T.Color(g.rgba[0], g.rgba[1], g.rgba[2])
      const material = new T.MeshStandardMaterial({
        color,
        roughness: hand ? 0.45 : ball ? 0.9 : g.name === 'tabletop' ? 0.58 : 0.48,
        metalness: hand ? 0.32 : 0,
        transparent: isNet,
        opacity: isNet ? 0.12 : 1,
      })
      if (floor) {
        this.floorTexture = maple()
        material.map = this.floorTexture
        material.color.set(0xffffff)
      }
      const mesh = new T.Mesh(physicalGeometry(g), material)
      mesh.castShadow = !floor && !isNet
      mesh.receiveShadow = true
      if (ball) this.ballId = g.id
      if (isNet) this.netDetail(mesh, g.size)
      if (g.name === 'tabletop') this.tableLines(mesh, g.size)
      this.dynamic.set(g.id, mesh)
      this.scene.add(mesh)
    }
    if (fingerCount !== 14 || palmCount !== 2 || this.ballId < 0 || meta.fingerBodies !== 14)
      throw Error('Actual articulated palms/fingers not represented')
    canvas.dataset.actualFingerBodies = String(fingerCount)
    canvas.dataset.actualPalms = String(palmCount)
    canvas.dataset.mappedCadBodies = String(this.bodyGroups.size)
    canvas.dataset.physicsHz = String(meta.physicsHz)
    canvas.dataset.visualTriangles = String(tris)
    this.room()
    this.trailGeo.setAttribute(
      'position',
      new T.BufferAttribute(this.trailBuffer, 3).setUsage(T.DynamicDrawUsage),
    )
    this.trailGeo.setDrawRange(0, 0)
    this.trail = new T.Line(
      this.trailGeo,
      new T.LineBasicMaterial({ color: 0xf5b054, transparent: true, opacity: 0.85 }),
    )
    this.trail.frustumCulled = false
    this.trail.visible = false
    this.scene.add(this.trail)
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(4.3, -0.9, 3.0)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(0, 1.75, 0.85)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.12
    this.orbit.minDistance = 1.35
    this.orbit.maxDistance = 13
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.025
    this.orbit.addEventListener('start', () => {
      this.cameraMove = undefined
    })
    this.orbit.addEventListener('change', () => {
      this.drawDirty = true
    })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas.parentElement!)
    this.resize()
  }
  private box(x: number, y: number, z: number, px: number, py: number, pz: number, material: T.Material) {
    const mesh = new T.Mesh(new T.BoxGeometry(x, y, z), material)
    mesh.position.set(px, py, pz)
    mesh.receiveShadow = true
    this.scene.add(mesh)
    return mesh
  }
  private room() {
    // Visual-only surroundings outside the physical table/robot; no fake players or props.
    const wall = mat(0xe3e4e0, 0.93),
      trim = mat(0x334e66, 0.7),
      glass = mat(0xc9dce4, 0.5)
    this.box(8.8, 0.14, 4.6, 0, 5.88, 2.3, wall)
    this.box(8.8, 0.18, 1.18, 0, 5.8, 0.59, trim)
    this.box(0.14, 11.6, 4.6, -4.27, 0.15, 2.3, wall)
    this.box(0.17, 11.6, 1.18, -4.19, 0.15, 0.59, trim)
    for (let x = -3.5; x < 4; x += 1.4) {
      this.box(0.75, 0.08, 0.9, x, 5.79, 2.85, glass)
      this.box(0.76, 0.12, 0.03, x, 5.74, 2.39, trim)
    }
    for (let y = -3.5; y < 5; y += 1.75) {
      this.box(0.08, 0.95, 0.8, -4.18, y, 2.9, glass)
    }
    for (let x of [-3.1, 3.1]) {
      const line = new T.Mesh(new T.PlaneGeometry(0.045, 10), mat(0xf4f5e9))
      line.position.set(x, 0, 0.003)
      this.scene.add(line)
    }
  }
  private tableLines(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size
    const white = mat(0xf4f6ef, 0.9)
    for (const sign of [-1, 1]) {
      const side = new T.Mesh(new T.BoxGeometry(0.02, 2 * y, 0.001), white)
      side.position.set(sign * (x - 0.01), 0, z + 0.0005)
      mesh.add(side)
      const end = new T.Mesh(new T.BoxGeometry(2 * x, 0.02, 0.001), white)
      end.position.set(0, sign * (y - 0.01), z + 0.0005)
      mesh.add(end)
    }
    const center = new T.Mesh(new T.BoxGeometry(0.003, 2 * y, 0.001), white)
    center.position.set(0, 0, z + 0.0005)
    mesh.add(center)
  }
  private netDetail(mesh: T.Mesh, size: number[]) {
    const [x, , z] = size
    const m = new T.LineBasicMaterial({ color: 0x1c303e, transparent: true, opacity: 0.8 })
    const p: number[] = []
    for (let a = -x; a <= x + 0.001; a += 0.024) p.push(a, 0, -z, a, 0, z)
    for (let h = -z; h <= z + 0.001; h += 0.019) p.push(-x, 0, h, x, 0, h)
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
    mesh.add(new T.LineSegments(g, m))
    const tape = new T.Mesh(new T.BoxGeometry(2 * x, 0.014, 0.013), mat(0xf4f5ef))
    tape.position.z = z - 0.0065
    mesh.add(tape)
  }
  update(frame: Frame) {
    for (const [id, group] of this.bodyGroups) {
      const a = id * 3,
        b = id * 4
      group.position.set(frame.bodyPos[a], frame.bodyPos[a + 1], frame.bodyPos[a + 2])
      group.quaternion.set(
        frame.bodyQuat[b + 1],
        frame.bodyQuat[b + 2],
        frame.bodyQuat[b + 3],
        frame.bodyQuat[b],
      )
    }
    for (const [id, mesh] of this.dynamic) {
      const a = id * 3,
        b = id * 9,
        p = frame.geomPos,
        R = frame.geomMat
      mesh.position.set(p[a], p[a + 1], p[a + 2])
      this.matrix.set(
        R[b],
        R[b + 1],
        R[b + 2],
        0,
        R[b + 3],
        R[b + 4],
        R[b + 5],
        0,
        R[b + 6],
        R[b + 7],
        R[b + 8],
        0,
        0,
        0,
        0,
        1,
      )
      mesh.quaternion.setFromRotationMatrix(this.matrix)
    }
    if (frame.time < this.lastTime) {
      this.trailN = 0
      this.trailGeo.setDrawRange(0, 0)
    }
    if (frame.time > this.lastTime && this.trailN < 240) {
      const p = this.dynamic.get(this.ballId)!.position
      this.trailBuffer.set([p.x, p.y, p.z], 3 * this.trailN++)
      this.trailGeo.attributes.position.needsUpdate = true
      this.trailGeo.setDrawRange(0, this.trailN)
    }
    this.lastTime = frame.time
    this.drawDirty = true
  }
  setTrail(on: boolean) {
    this.trail.visible = on
    this.drawDirty = true
  }
  setCamera(mode: TableCamera) {
    const map: Record<TableCamera, [number[], number[]]> = {
      wide: [
        [5.1, -2.8, 4.0],
        [0, 2.35, 0.85],
      ],
      table: [
        [4.3, -0.9, 3.0],
        [0, 1.75, 0.85],
      ],
      player: [
        [1.85, -1.4, 1.55],
        [0.1, 0.6, 0.88],
      ],
      top: [
        [0.01, 2.15, 5.2],
        [0, 2.15, 0.5],
      ],
    }
    const [p, t] = map[mode]
    this.cameraMove = {
      from: this.camera.position.clone(),
      to: new T.Vector3(p[0], p[1], p[2]),
      fromTarget: this.orbit.target.clone(),
      toTarget: new T.Vector3(t[0], t[1], t[2]),
      start: performance.now(),
    }
    this.tracking = true
    this.drawDirty = true
  }
  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65))
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.drawDirty = true
  }
  render(now: number) {
    if (this.cameraMove) {
      const f = Math.min(1, (now - this.cameraMove.start) / 350),
        e = f * f * (3 - 2 * f)
      this.camera.position.lerpVectors(this.cameraMove.from, this.cameraMove.to, e)
      this.orbit.target.lerpVectors(this.cameraMove.fromTarget, this.cameraMove.toTarget, e)
      if (f === 1) {
        this.cameraMove = undefined
        this.tracking = false
      }
      this.drawDirty = true
    }
    if (this.orbit.update() || this.tracking) this.drawDirty = true
    if (this.drawDirty) {
      this.renderer.render(this.scene, this.camera)
      this.drawDirty = false
    }
  }
  dispose() {
    this.observer.disconnect()
    this.orbit.dispose()
    this.scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Line) {
        obj.geometry.dispose()
        const material = obj.material
        for (const m of Array.isArray(material) ? material : [material]) m.dispose()
      }
    })
    this.floorTexture?.dispose()
    this.scene.environment?.dispose()
    this.renderer.dispose()
  }
}
