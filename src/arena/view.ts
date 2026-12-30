import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { ArenaWorld } from './world'
import { BASKETBALL } from './contract'

export type CameraMode = 'court' | 'side' | 'top'
const zAxis = new T.Vector3(0, 0, 1)

const geomMatrix = new T.Matrix4()

/** MuJoCo stores consecutive row-major 3×3 rotation matrices in geom_xmat. */
export function setGeomRotation(rotation: T.Quaternion, r: ArrayLike<number>, i: number) {
  geomMatrix.set(
    r[i],
    r[i + 1],
    r[i + 2],
    0,
    r[i + 3],
    r[i + 4],
    r[i + 5],
    0,
    r[i + 6],
    r[i + 7],
    r[i + 8],
    0,
    0,
    0,
    0,
    1,
  )
  return rotation.setFromRotationMatrix(geomMatrix)
}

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
function ballTexture() {
  return canvasTexture(1024, 512, (ctx) => {
    ctx.fillStyle = '#df6525'
    ctx.fillRect(0, 0, 1024, 512)
    // Repeated visible rubber pebbles and seam loops; these are strictly visual.
    for (let y = 4; y < 512; y += 8)
      for (let x = 4; x < 1024; x += 8) {
        ctx.fillStyle = (x + y) % 24 === 0 ? '#e87735' : '#d85e20'
        ctx.beginPath()
        ctx.arc(x + (y % 16 === 4 ? 1 : -1), y, 1.6, 0, Math.PI * 2)
        ctx.fill()
      }
    ctx.strokeStyle = '#2c211d'
    ctx.lineWidth = 9
    for (const x of [0, 256, 512, 768, 1024]) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, 512)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.moveTo(0, 256)
    ctx.lineTo(1024, 256)
    ctx.stroke()
    for (const sign of [-1, 1]) {
      ctx.beginPath()
      for (let x = 0; x <= 1024; x += 3) {
        const y = 256 + sign * 145 * Math.sin((x / 1024) * Math.PI * 2)
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  })
}
function woodTexture() {
  return canvasTexture(1024, 512, (ctx) => {
    ctx.fillStyle = '#c8a37c'
    ctx.fillRect(0, 0, 1024, 512)
    for (let y = 0; y < 512; y += 16) {
      for (let x = -128; x < 1024; x += 128) {
        const offset = y % 32 === 0 ? 0 : 48
        const t = Math.floor((x + 128) * 37 + y * 71) % 7
        ctx.fillStyle = ['#d4b594', '#cfad89', '#d1b08d', '#c9a780', '#d9bd9d', '#d2b390', '#c6a17d'][t]
        ctx.fillRect(x + offset, y, 127, 15.5)
        ctx.fillStyle = '#bb956b66'
        ctx.fillRect(x + offset + 3, y + 5, 115, 0.8)
        ctx.fillStyle = '#ebd3b380'
        ctx.fillRect(x + offset + 7, y + 11, 92, 0.65)
      }
    }
  })
}

export function flatLine(points: T.Vector3[], color: number, transparency = 1) {
  return new T.Line(
    new T.BufferGeometry().setFromPoints(points),
    new T.LineBasicMaterial({ color, transparent: transparency < 1, opacity: transparency }),
  )
}
function ring(center: T.Vector3, radius: number, from = 0, to = Math.PI * 2, count = 64) {
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / count
    return new T.Vector3(
      center.x + radius * Math.cos(angle),
      center.y + radius * Math.sin(angle),
      center.z,
    )
  })
}

/** Draw actual MuJoCo shape poses, not an unrelated animation. Paint, net and
 * robot trim are intentionally visual-only and never participate in scoring. */
export class ArenaView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(35, 1, 0.02, 100)
  private orbit: OrbitControls
  private geoms: T.Mesh[] = []
  private courtMarks = new T.Group()
  private net = new T.Group()
  private floor: T.Mesh
  private trail: T.Line
  private trailGeo = new T.BufferGeometry()
  private trailBuffer = new Float32Array(3 * 400)
  private trailLength = 0
  private lastDistance = BASKETBALL.initialRange as number
  private cameraMode: CameraMode = 'court'
  private dirty = true
  private cameraChangedByUser = false
  private move?: {
    start: number
    from: T.Vector3
    targetFrom: T.Vector3
    to: T.Vector3
    target: T.Vector3
  }
  private lastRecorded = -1
  private shadowLight = new T.DirectionalLight(0xfff3e2, 2.15)

  constructor(
    private world: ArenaWorld,
    private canvas: HTMLCanvasElement,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.82
    const pmrem = new T.PMREMGenerator(this.renderer)
    const environment = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(environment, 0.06).texture
    this.scene.environmentIntensity = 0.43
    environment.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xf4f9ff, 0xb3b9be, 1.35))
    this.shadowLight.position.set(1.3, -4, 7)
    this.shadowLight.target.position.set(1.5, 0, 0)
    this.shadowLight.castShadow = true
    Object.assign(this.shadowLight.shadow.camera, {
      left: -4.5,
      right: 4.5,
      top: 4.5,
      bottom: -4.5,
      near: 0.1,
      far: 15,
    })
    this.shadowLight.shadow.camera.updateProjectionMatrix()
    this.shadowLight.shadow.mapSize.set(1536, 1536)
    this.shadowLight.shadow.normalBias = 0.015
    this.scene.add(this.shadowLight, this.shadowLight.target)
    const fill = new T.DirectionalLight(0xe2ecff, 1.1)
    fill.position.set(-2, 4, 2.5)
    this.scene.add(fill)

    const { m } = world
    const leather = ballTexture()
    for (let i = 0; i < m.ngeom; i++) {
      const size = Array.from(m.geom_size.slice(3 * i, 3 * i + 3) as Float64Array)
      const rgba = Array.from(m.geom_rgba.slice(4 * i, 4 * i + 4) as Float32Array)
      const name = world.geomNames[i]
      const isFloor = m.geom_type[i] === 0,
        isBall = i === world.ballGeom,
        isBoard = name === 'backboard'
      const material = new T.MeshStandardMaterial({
        color: isBall ? new T.Color(0xffffff) : new T.Color(rgba[0], rgba[1], rgba[2]),
        roughness: isBall ? 0.84 : isBoard ? 0.14 : 0.36,
        metalness: isFloor || isBall || isBoard ? 0 : 0.25,
        transparent: isBoard,
        opacity: isBoard ? 0.51 : 1,
        map: isBall ? leather : undefined,
      })
      if (isFloor) material.color.setHex(0xcbd2d9)
      const mesh = new T.Mesh(geometry(m.geom_type[i], size), material)
      mesh.castShadow = !isFloor && !isBoard
      mesh.receiveShadow = true
      if (isBoard) this.boardTrim(mesh, size)
      if (name === 'base') this.baseTrim(mesh, size)
      this.geoms.push(mesh)
      this.scene.add(mesh)
    }
    this.floor = this.geoms.find((_, i) => m.geom_type[i] === 0)!
    this.makeCourt()
    this.makeNet()
    this.scene.add(this.courtMarks, this.net)
    this.trailGeo.setAttribute(
      'position',
      new T.BufferAttribute(this.trailBuffer, 3).setUsage(T.DynamicDrawUsage),
    )
    this.trailGeo.setDrawRange(0, 0)
    this.trail = new T.Line(
      this.trailGeo,
      new T.LineBasicMaterial({ color: 0xd5481c, transparent: true, opacity: 0.85 }),
    )
    this.trail.frustumCulled = false
    this.scene.add(this.trail)
    this.camera.up.copy(zAxis)
    this.camera.position.set(1.25, -6, 3.6)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(1.55, 0, 1.4)
    this.orbit.enableDamping = true
    this.orbit.maxDistance = 12
    this.orbit.minDistance = 2
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02
    this.orbit.screenSpacePanning = false
    this.orbit.addEventListener('start', () => {
      this.move = undefined
      this.cameraChangedByUser = true
    })
    this.orbit.addEventListener('change', () => {
      this.dirty = true
    })
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    new MutationObserver(() => this.setTheme()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    this.setTheme()
    this.resize()
    this.reset(world.d.mocap_pos[0])
  }

  private boardTrim(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size
    const face = -x - 0.001
    const border = [
      [-y, -z],
      [y, -z],
      [y, z],
      [-y, z],
      [-y, -z],
    ].map(([a, b]) => new T.Vector3(face, a, b))
    const square = [
      [-0.2, -0.3],
      [0.2, -0.3],
      [0.2, -0.04],
      [-0.2, -0.04],
      [-0.2, -0.3],
    ].map(([a, b]) => new T.Vector3(face - 0.002, a, b))
    mesh.add(flatLine(border, 0xf4f7fb), flatLine(square, 0xf4f7fb))
  }

  private baseTrim(mesh: T.Mesh, size: number[]) {
    const [x, y, z] = size
    const band = new T.Mesh(
      new T.BoxGeometry(x * 2 + 0.006, y * 2 + 0.006, 0.045),
      new T.MeshStandardMaterial({ color: 0xa8b4c2, roughness: 0.36, metalness: 0.55 }),
    )
    band.position.z = z - 0.055
    mesh.add(band)
    const inset = new T.Mesh(
      new T.BoxGeometry(0.2, 0.006, 0.1),
      new T.MeshStandardMaterial({ color: 0x131e2b, roughness: 0.5 }),
    )
    inset.position.set(0, -y - 0.004, z - 0.185)
    mesh.add(inset)
    const lamp = new T.Mesh(
      new T.SphereGeometry(0.017, 16, 12),
      new T.MeshStandardMaterial({ color: 0x65b698, emissive: 0x175a3c, emissiveIntensity: 0.45 }),
    )
    lamp.position.set(0.072, -y - 0.012, z - 0.185)
    mesh.add(lamp)
  }

  private makeCourt() {
    const court = new T.Mesh(
      new T.PlaneGeometry(5.6, 3.5),
      new T.MeshStandardMaterial({ map: woodTexture(), roughness: 0.83 }),
    )
    court.position.set(1.65, 0, 0.001)
    court.receiveShadow = true
    this.scene.add(court)
    const z = 0.004,
      white = 0xf9f3e5
    this.scene.add(
      flatLine(
        [
          [-1.1, -1.7],
          [4.4, -1.7],
          [4.4, 1.7],
          [-1.1, 1.7],
          [-1.1, -1.7],
        ].map(([x, y]) => new T.Vector3(x, y, z)),
        white,
      ),
    )
    this.scene.add(flatLine([new T.Vector3(-0.55, -1.7, z), new T.Vector3(-0.55, 1.7, z)], white))
    this.scene.add(flatLine(ring(new T.Vector3(-0.55, 0, z), 0.67, -Math.PI / 2, Math.PI / 2), white))
  }

  private makeNet() {
    const radius = BASKETBALL.rimRadius
    for (let i = 0; i < 12; i++) {
      const p = (i * Math.PI * 2) / 12
      for (const dir of [-1, 1]) {
        this.net.add(
          flatLine(
            [
              new T.Vector3(radius * Math.cos(p), radius * Math.sin(p), 0),
              new T.Vector3(0.23 * Math.cos(p + dir * 0.16), 0.23 * Math.sin(p + dir * 0.16), -0.18),
              new T.Vector3(0.2 * Math.cos(p + dir * 0.32), 0.2 * Math.sin(p + dir * 0.32), -0.36),
            ],
            0xf1f3f8,
            0.88,
          ),
        )
      }
    }
  }

  reset(distance: number) {
    this.lastDistance = distance
    this.net.position.set(distance, 0, BASKETBALL.hoopHeight)
    for (const obj of [...this.courtMarks.children]) {
      if (obj instanceof T.Line) {
        obj.geometry.dispose()
        ;(obj.material as T.Material).dispose()
      }
      this.courtMarks.remove(obj)
    }
    const z = 0.004,
      white = 0xf9f3e5,
      front = distance - 1.2,
      back = distance + 0.7
    this.courtMarks.add(
      flatLine(
        [
          new T.Vector3(back, -0.68, z),
          new T.Vector3(front, -0.68, z),
          new T.Vector3(front, 0.68, z),
          new T.Vector3(back, 0.68, z),
        ],
        white,
      ),
      flatLine(ring(new T.Vector3(front, 0, z), 0.68, Math.PI / 2, (3 * Math.PI) / 2), white),
    )
    this.trailLength = 0
    this.lastRecorded = -1
    this.trailGeo.setDrawRange(0, 0)
    this.sync()
    if (!this.cameraChangedByUser) this.setCamera(this.cameraMode, false)
  }

  private resize() {
    const width = this.canvas.clientWidth,
      height = this.canvas.clientHeight
    if (width < 1 || height < 1) return
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    if (!this.cameraChangedByUser) this.setCamera(this.cameraMode, false)
    this.dirty = true
  }

  setCamera(mode: CameraMode, animate = true) {
    this.cameraMode = mode
    this.cameraChangedByUser = false
    const narrow = Math.max(1, 1.18 / this.camera.aspect)
    const x = (this.lastDistance + 0.45) / 2
    const target = new T.Vector3(x, 0, 1.3)
    const offset =
      mode === 'top'
        ? new T.Vector3(0, -0.01, 6.7)
        : mode === 'side'
          ? new T.Vector3(0, -6.0, 1.2)
          : new T.Vector3(-2.15, -5.6, 2.65)
    const to = target.clone().addScaledVector(offset, narrow)
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.move = {
        start: performance.now(),
        from: this.camera.position.clone(),
        targetFrom: this.orbit.target.clone(),
        to,
        target,
      }
    } else {
      this.move = undefined
      this.camera.position.copy(to)
      this.orbit.target.copy(target)
      this.orbit.update()
    }
    this.dirty = true
  }

  private setTheme() {
    const dark = document.documentElement.dataset.theme === 'dark'
    this.scene.background = new T.Color(dark ? 0x1d242e : 0xe5ebf0)
    ;(this.floor.material as T.MeshStandardMaterial).color.setHex(dark ? 0x35404e : 0xcbd2d9)
    this.dirty = true
  }

  sync(record = false) {
    const d = this.world.d
    const p = d.geom_xpos,
      r = d.geom_xmat
    for (let i = 0; i < this.geoms.length; i++) {
      const k = 9 * i,
        j = 3 * i,
        mesh = this.geoms[i]
      mesh.position.set(p[j], p[j + 1], p[j + 2])
      setGeomRotation(mesh.quaternion, r, k)
    }
    if (
      record &&
      this.world.time - this.lastRecorded >= 0.012 &&
      this.trailLength < this.trailBuffer.length / 3
    ) {
      const at = this.trailLength * 3
      this.trailBuffer.set(this.world.ball, at)
      this.trailLength++
      this.lastRecorded = this.world.time
      this.trailGeo.setDrawRange(0, this.trailLength)
      this.trailGeo.getAttribute('position').needsUpdate = true
    }
    this.dirty = true
  }

  render(now: number) {
    if (this.move) {
      const m = this.move
      const t = Math.min(1, (now - m.start) / 600),
        a = t * t * (3 - 2 * t)
      this.camera.position.lerpVectors(m.from, m.to, a)
      this.orbit.target.lerpVectors(m.targetFrom, m.target, a)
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
