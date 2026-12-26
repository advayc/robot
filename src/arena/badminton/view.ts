import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { geometry, flatLine, type CameraMode } from '../view'
import type { BadmintonWorld } from './world'

/** Every transform comes directly from native MuJoCo geom poses. */
export class BadmintonView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(36, 1, 0.02, 100)
  private orbit: OrbitControls
  private meshes: T.Mesh[] = []
  private matrix = new T.Matrix4()
  private floor: T.Mesh
  private mode: CameraMode = 'court'
  private dirty = true
  private changed = false
  private move?: { start: number; from: T.Vector3; to: T.Vector3; target: T.Vector3; old: T.Vector3 }
  private trail = new T.BufferGeometry()
  private buffer = new Float32Array(3 * 600)
  private count = 0
  private last = -1
  private trace: T.Line
  constructor(
    private world: BadmintonWorld,
    private canvas: HTMLCanvasElement,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    const pmrem = new T.PMREMGenerator(this.renderer),
      env = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(env, 0.06).texture
    this.scene.environmentIntensity = 0.42
    env.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xe6f0ff, 0xd2ddda, 1.5))
    const key = new T.DirectionalLight(0xfff4e7, 2.2)
    key.position.set(1, -5, 8)
    key.target.position.set(0.4, 0, 0)
    key.castShadow = true
    Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.1, far: 20 })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.mapSize.set(1536, 1536)
    key.shadow.normalBias = 0.015
    this.scene.add(key, key.target)
    const fill = new T.DirectionalLight(0xd9ecff, 0.8)
    fill.position.set(-3, 4, 5)
    this.scene.add(fill)
    const m = world.m
    for (let i = 0; i < m.ngeom; i++) {
      const type = m.geom_type[i],
        size = Array.from(m.geom_size.slice(i * 3, i * 3 + 3) as Float64Array)
      const rgba = Array.from(m.geom_rgba.slice(i * 4, i * 4 + 4) as Float32Array)
      const name = world.geomNames[i]
      const material = new T.MeshStandardMaterial({
        color: new T.Color(rgba[0], rgba[1], rgba[2]),
        roughness: name === 'court' ? 0.9 : 0.4,
        metalness: name === 'court' || name === 'net' || name.startsWith('shuttle') ? 0 : 0.18,
        transparent: name === 'net' || name === 'racket_face',
        opacity: name === 'net' ? 0.075 : name === 'racket_face' ? 0.2 : 1,
        depthWrite: name !== 'net' && name !== 'racket_face',
      })
      const mesh = new T.Mesh(geometry(type, size), material)
      mesh.castShadow = type !== 0 && name !== 'net'
      mesh.receiveShadow = true
      if (name === 'net') this.netTrim(mesh, size)
      if (name === 'racket_face') this.racketTrim(mesh, size)
      if (name === 'shuttle_skirt') this.skirtTrim(mesh, size)
      if (name === 'base') this.baseTrim(mesh, size)
      this.meshes.push(mesh)
      this.scene.add(mesh)
    }
    this.floor = this.meshes.find((_, i) => m.geom_type[i] === 0)!
    this.courtPaint()
    this.trail.setAttribute(
      'position',
      new T.BufferAttribute(this.buffer, 3).setUsage(T.DynamicDrawUsage),
    )
    this.trail.setDrawRange(0, 0)
    this.trace = new T.Line(
      this.trail,
      new T.LineBasicMaterial({ color: 0xe8f5b9, transparent: true, opacity: 0.96 }),
    )
    this.trace.frustumCulled = false
    this.scene.add(this.trace)
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(-3, -10, 4.2)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true
    this.orbit.target.set(0.6, 0, 1.25)
    this.orbit.minDistance = 3
    this.orbit.maxDistance = 17
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02
    this.orbit.screenSpacePanning = false
    this.orbit.addEventListener('change', () => (this.dirty = true))
    this.orbit.addEventListener('start', () => {
      this.move = undefined
      this.changed = true
    })
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    new MutationObserver(() => this.theme()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    this.theme()
    this.resize()
    this.reset()
  }
  private courtPaint() {
    const mat = new T.MeshStandardMaterial({ color: 0x2a8065, roughness: 0.94 })
    const court = new T.Mesh(new T.PlaneGeometry(6.85, 3), mat)
    court.position.set(0.775, 0, 0.001)
    court.receiveShadow = true
    this.scene.add(court)
    const z = 0.004,
      c = 0xf7f7e9
    const line = (points: number[][]) =>
      this.scene.add(
        flatLine(
          points.map(([x, y]) => new T.Vector3(x, y, z)),
          c,
        ),
      )
    line([
      [-2.65, -1.5],
      [4.2, -1.5],
      [4.2, 1.5],
      [-2.65, 1.5],
      [-2.65, -1.5],
    ])
    for (const x of [-2.05, -0.75, 0, 0.75, 3.55])
      line([
        [x, -1.5],
        [x, 1.5],
      ])
    line([
      [-2.65, 0],
      [-0.75, 0],
    ])
    line([
      [0.75, 0],
      [4.2, 0],
    ])
    // Edge strip marks the legal court boundary, not a physical wall.
    for (const x of [-2.65, 4.2]) {
      const band = new T.Mesh(new T.PlaneGeometry(0.04, 3), new T.MeshBasicMaterial({ color: c }))
      band.position.set(x, 0, z)
      this.scene.add(band)
    }
  }
  private netTrim(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size
    for (let i = 0; i <= 30; i++) {
      const a = -y + (2 * y * i) / 30
      mesh.add(
        flatLine([new T.Vector3(-x - 0.002, a, -z), new T.Vector3(-x - 0.002, a, z)], 0xe2ebe7, 0.85),
      )
    }
    for (let i = 0; i <= 8; i++) {
      const a = -z + (2 * z * i) / 8
      mesh.add(
        flatLine([new T.Vector3(-x - 0.002, -y, a), new T.Vector3(-x - 0.002, y, a)], 0xe2ebe7, 0.85),
      )
    }
    const top = new T.Mesh(
      new T.BoxGeometry(x * 2 + 0.015, y * 2, 0.028),
      new T.MeshStandardMaterial({ color: 0xe3e9e4, roughness: 0.6 }),
    )
    top.position.z = z - 0.014
    mesh.add(top)
  }
  private racketTrim(mesh: T.Mesh, size: number[]) {
    const radius = size[0],
      thickness = size[1]
    const hoop = new T.Mesh(
      new T.TorusGeometry(radius, 0.009, 8, 48),
      new T.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.28, metalness: 0.35 }),
    )
    hoop.position.z = thickness
    mesh.add(hoop)
    for (let i = -5; i <= 5; i++) {
      const a = (radius * i) / 6
      const b = Math.sqrt(radius * radius - a * a),
        z = thickness + 0.001
      mesh.add(flatLine([new T.Vector3(a, -b, z), new T.Vector3(a, b, z)], 0x5d6c78, 0.9))
      mesh.add(flatLine([new T.Vector3(-b, a, z), new T.Vector3(b, a, z)], 0x5d6c78, 0.9))
    }
  }
  private skirtTrim(mesh: T.Mesh, size: number[]) {
    const [r, h] = size
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      mesh.add(
        flatLine(
          [
            new T.Vector3(r * Math.cos(a), r * Math.sin(a), -h),
            new T.Vector3(r * Math.cos(a), r * Math.sin(a), h),
          ],
          0xb4c1a9,
        ),
      )
    }
  }
  private baseTrim(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size
    const cap = new T.Mesh(
      new T.BoxGeometry(x * 2 + 0.008, y * 2 + 0.008, 0.05),
      new T.MeshStandardMaterial({ color: 0xb7c2d0, metalness: 0.4, roughness: 0.3 }),
    )
    cap.position.z = z - 0.035
    mesh.add(cap)
    const inset = new T.Mesh(
      new T.BoxGeometry(0.16, 0.006, 0.065),
      new T.MeshStandardMaterial({ color: 0x14212e }),
    )
    inset.position.set(0, -y - 0.004, z - 0.11)
    mesh.add(inset)
  }
  reset() {
    this.count = 0
    this.last = -1
    this.trail.setDrawRange(0, 0)
    this.sync()
    if (!this.changed) this.setCamera(this.mode, false)
  }
  sync(record = false) {
    const d = this.world.d,
      p = d.geom_xpos,
      r = d.geom_xmat
    for (let i = 0; i < this.meshes.length; i++) {
      const k = 9 * i,
        j = 3 * i,
        mesh = this.meshes[i]
      mesh.position.set(p[j], p[j + 1], p[j + 2])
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
    if (record && this.world.time - this.last >= 0.008 && this.count < this.buffer.length / 3) {
      this.buffer.set(this.world.shuttle, this.count * 3)
      this.count++
      this.last = this.world.time
      this.trail.setDrawRange(0, this.count)
      this.trail.getAttribute('position').needsUpdate = true
    }
    this.dirty = true
  }
  private theme() {
    const dark = document.documentElement.dataset.theme === 'dark'
    this.scene.background = new T.Color(dark ? 0x1d242e : 0xe4ebef)
    ;(this.floor.material as T.MeshStandardMaterial).color.setHex(dark ? 0x37434e : 0xc9d2d7)
    ;(this.trace.material as T.LineBasicMaterial).color.setHex(dark ? 0xefedaf : 0x207f65)
    this.dirty = true
  }
  private resize() {
    const width = this.canvas.clientWidth,
      height = this.canvas.clientHeight
    if (!width || !height) return
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    if (!this.changed) this.setCamera(this.mode, false)
    this.dirty = true
  }
  setCamera(mode: CameraMode, animate = true) {
    this.mode = mode
    this.changed = false
    const target = new T.Vector3(0.65, 0, 1.15)
    const offset =
      mode === 'top'
        ? new T.Vector3(0, -0.01, 10)
        : mode === 'side'
          ? new T.Vector3(0, -9.5, 1.35)
          : new T.Vector3(-3, -9, 4.25)
    const to = target.clone().addScaledVector(offset, Math.max(1, 1.18 / this.camera.aspect))
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.move = {
        start: performance.now(),
        from: this.camera.position.clone(),
        to,
        old: this.orbit.target.clone(),
        target,
      }
    else {
      this.move = undefined
      this.camera.position.copy(to)
      this.orbit.target.copy(target)
      this.orbit.update()
    }
    this.dirty = true
  }
  render(now: number) {
    if (this.move) {
      const m = this.move,
        t = Math.min(1, (now - m.start) / 600),
        a = t * t * (3 - 2 * t)
      this.camera.position.lerpVectors(m.from, m.to, a)
      this.orbit.target.lerpVectors(m.old, m.target, a)
      if (t === 1) this.move = undefined
      this.dirty = true
    }
    this.orbit.update()
    if (this.dirty) {
      this.renderer.render(this.scene, this.camera)
      this.dirty = false
    }
  }
}
