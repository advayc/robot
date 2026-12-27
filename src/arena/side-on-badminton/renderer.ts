import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { loadG1Visual, type G1Visual } from '../humanoid/gym'
import { geometry } from '../view'
import type { Frame, RenderMeta } from './contract'
import type { GeomMeta } from '../table-tennis/contract'
import { COURT_CAMERA, racketHead, shuttleFeathers } from './equipment'
export type BadmintonCamera = 'wide' | 'court' | 'player' | 'top'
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
export class SideOnBadmintonView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(40, 1, 0.015, 100)
  private orbit: OrbitControls
  private bodyGroups = new Map<number, T.Group>()
  private dynamic = new Map<number, T.Object3D>()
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
  private rightWall = new T.Group()
  static async create(
    canvas: HTMLCanvasElement,
    meta: RenderMeta,
    bytes: Uint8Array,
    manifest: G1Visual,
  ) {
    return new SideOnBadmintonView(canvas, meta, await loadG1Visual(bytes, manifest), manifest)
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
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 8, bottom: -8, near: 0.1, far: 15 })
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
    const racketRim = meta.geoms.filter((g) => g.name.startsWith('racket_rim_'))
    if (racketRim.length !== 24 || !racketRim.every((g) => g.size[0] === racketRim[0].size[0]))
      throw Error('Expected the pinned 24-capsule racket rim')
    for (const g of meta.geoms) {
      // Racket rim colliders remain in MuJoCo, but are represented visually
      // by a single continuous inset frame in the face's compiled geom frame.
      if (g.name.startsWith('racket_rim_')) continue
      if (g.name === 'racket_face' || g.name === 'shuttle_skirt') {
        const detail =
          g.name === 'racket_face'
            ? racketHead(g.size, racketRim[0].size[0])
            : shuttleFeathers(g.vertices ?? [])
        this.dynamic.set(g.id, detail)
        this.scene.add(detail)
        continue
      }
      const hand = /^(left|right)_(articulated_palm|hand_)/.test(g.name),
        floor = g.name === 'floor',
        isNet = g.name === 'net',
        ball = g.name === 'shuttle_cork'
      if (hand) {
        if (g.name.includes('articulated_palm')) palmCount++
        else fingerCount++
      }
      const color = new T.Color(g.rgba[0], g.rgba[1], g.rgba[2])
      const material = new T.MeshStandardMaterial({
        color,
        roughness: hand ? 0.45 : ball || g.name === 'racket_handle' ? 0.88 : 0.48,
        metalness: hand ? 0.32 : 0,
        transparent: isNet,
        opacity: isNet ? 0.1 : 1,
        depthWrite: !isNet,
      })
      if (ball) material.color.setHex(0xe9dfcb)
      if (g.name === 'racket_handle') material.color.setHex(0x25282b)
      if (floor) {
        this.floorTexture = maple()
        material.map = this.floorTexture
        material.color.set(0xffffff)
      }
      const mesh = new T.Mesh(floor ? new T.PlaneGeometry(9.6, 16.8) : physicalGeometry(g), material)
      mesh.castShadow = !floor && !isNet
      mesh.receiveShadow = true
      if (ball) this.ballId = g.id
      if (isNet) this.netDetail(mesh, g.size)
      this.dynamic.set(g.id, mesh)
      this.scene.add(mesh)
    }
    if (fingerCount !== 14 || palmCount !== 2 || this.ballId < 0 || meta.fingerBodies !== 14)
      throw Error('Actual articulated palms/fingers not represented')
    canvas.dataset.equipmentVisual = 'open-16-feather-shuttle-woven-racket'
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
    this.camera.position.set(...COURT_CAMERA.position)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(...COURT_CAMERA.target)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.12
    this.orbit.minDistance = 1.35
    this.orbit.maxDistance = 21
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
    // Render-only indoor surroundings and regulation painted court lines. All
    // physical contact remains in the exact pinned XML, not in these meshes.
    const wall = mat(0xe2e6e7, 0.95),
      trim = mat(0x28475c, 0.84),
      glass = mat(0xc5d7e3, 0.48),
      paint = mat(0xf2f6ee, 0.86)
    this.box(9.6, 0.14, 5.2, 0.5, 8.55, 2.6, wall)
    this.box(9.6, 0.18, 1.32, 0.5, 8.45, 0.66, trim)
    this.box(0.14, 16.8, 5.2, -4.2, 0.3, 2.6, wall)
    this.box(0.18, 16.8, 1.32, -4.08, 0.3, 0.66, trim)
    for (let x = -3.2; x < 4.5; x += 1.5) {
      this.box(0.92, 0.06, 1.05, x, 8.39, 3.4, glass)
      this.box(0.96, 0.1, 0.04, x, 8.36, 2.85, trim)
    }
    for (let y = -5.6; y < 7.5; y += 2.2) this.box(0.05, 1.45, 0.9, -4.07, y, 3.35, glass)
    // The front-side camera looks toward the opposite side of the gym.
    // Hide this render-only wall when the user orbits outside it (cutaway).
    this.rightWall.add(this.box(0.14, 16.8, 5.2, 4.75, 0.3, 2.6, wall))
    this.rightWall.add(this.box(0.18, 16.8, 1.32, 4.64, 0.3, 0.66, trim))
    for (let y = -5.6; y < 7.5; y += 2.2)
      this.rightWall.add(this.box(0.05, 1.45, 0.9, 4.61, y, 3.35, glass))
    this.scene.add(this.rightWall)
    // A restrained indoor badminton mat gives the real white shuttle
    // contrast. It is a visual surface on the existing physical floor.
    const courtMat = new T.Mesh(new T.PlaneGeometry(6.1, 13.4), mat(0x236953, 0.86))
    courtMat.position.set(0.5, 1, 0.001)
    courtMat.receiveShadow = true
    this.scene.add(courtMat)
    const line = (x: number, y: number, w: number, h: number) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(w, h), paint)
      mesh.position.set(x, y, 0.002)
      this.scene.add(mesh)
    }
    // BWF nominal 13.4m×6.1m doubles; 5.18m singles; 1.98m short service line.
    for (const sign of [-1, 1]) {
      line(0.5 + sign * 3.05, 1, 0.04, 13.4)
      line(0.5 + sign * 2.59, 1, 0.04, 13.4)
      line(0.5, 1 + sign * 6.7, 6.1, 0.04)
      line(0.5, 1 + sign * 5.94, 6.1, 0.04)
      line(0.5, 1 + sign * 1.98, 6.1, 0.04)
      line(0.5, 1 + (sign * (1.98 + 6.7)) / 2, 0.04, 6.7 - 1.98)
    }
  }
  private netDetail(mesh: T.Mesh, size: number[]) {
    const [, a, b] = size,
      p: number[] = []
    for (let y = -a; y <= a + 0.001; y += 0.045) p.push(0, y, -b, 0, y, b)
    for (let z = -b; z <= b + 0.001; z += 0.045) p.push(0, -a, z, 0, a, z)
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
    mesh.add(
      new T.LineSegments(
        g,
        new T.LineBasicMaterial({ color: 0x203845, transparent: true, opacity: 0.85 }),
      ),
    )
    const tape = new T.Mesh(new T.BoxGeometry(0.025, 2 * a, 0.04), mat(0xeff1ea))
    tape.position.z = b - 0.02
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
  setCamera(mode: BadmintonCamera) {
    const map: Record<BadmintonCamera, [number[], number[]]> = {
      wide: [
        [9.8, -7.5, 7.5],
        [0.5, 1, 0.9],
      ],
      court: [[...COURT_CAMERA.position], [...COURT_CAMERA.target]],
      player: [
        [-2.45, -1.5, 1.85],
        [-0.22, 0.55, 0.92],
      ],
      top: [
        [0.51, 1, 15.4],
        [0.5, 1, 0],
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
      this.rightWall.visible = this.camera.position.x < 4.55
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
