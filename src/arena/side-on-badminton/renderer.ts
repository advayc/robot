import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { addVisor, loadG1Visual, type G1Visual } from '../humanoid/gym'
import { geometry } from '../view'
import { maple, courtWalls } from '../humanoid/court'
import { cork, COURT_CAMERA, racketHead, shuttleFeathers } from './equipment'
import type { Frame, Pose, RenderMeta } from './contract'
export type BadmintonCamera = 'wide' | 'court' | 'player' | 'top' | 'shuttle' | 'grip-camera'
function mat(color: number, roughness = 0.65, metalness = 0) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}
async function loadLinks(part: 'g1' | 'g1-hands') {
  const [json, glb] = await Promise.all(
    ['json', 'glb'].map((ext) => fetch('/embodiments/' + part + '.' + ext)),
  )
  if (!json.ok || !glb.ok) throw Error('Missing G1 visual for ' + part)
  const manifest: G1Visual = await json.json()
  const visual = await loadG1Visual(new Uint8Array(await glb.arrayBuffer()), manifest, part)
  return { part, visual, manifest }
}

function wrapHandle(handle: T.Mesh, [radius, half]: number[]) {
  // The handle capsule points toward its butt in local +Z.
  const spiral: T.Vector3[] = []
  for (let i = 0; i <= 240; i++) {
    const a = (i * Math.PI) / 10
    spiral.push(new T.Vector3(radius * Math.cos(a), radius * Math.sin(a), half * ((2 * i) / 240 - 1)))
  }
  const tape = new T.TubeGeometry(new T.CatmullRomCurve3(spiral), 240, 0.00048, 5)
  handle.add(new T.Mesh(tape, mat(0x39455d)))
  for (const [z, r, w, color] of [
    [half, 0.0175, 0.012, 0x132841],
    [half - 0.01, 0.01525, 0.003, 0xf5824a],
    [-half, 0.016, 0.014, 0x18406d],
    [-half + 0.01, 0.0153, 0.003, 0xf5824a],
  ]) {
    const band = new T.Mesh(new T.CylinderGeometry(r, r, w, 32).rotateX(Math.PI / 2), mat(color))
    band.position.z = z
    handle.add(band)
  }
}

export class SideOnBadmintonView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(40, 1, 0.015, 100)
  private orbit: OrbitControls
  private bodyGroups = new Map<number, T.Group>()
  private pelvis: T.Group
  private footShadows: { ankle: T.Group; shadow: T.Mesh<T.CircleGeometry, T.MeshBasicMaterial> }[] = []
  private dynamic = new Map<number, T.Object3D>()
  private opponent = new T.Group()
  private awayBodies = new Map<number, T.Group>()
  private awayRacket = new Map<number, T.Object3D>()
  private drill?: Frame['drill']
  private matrix = new T.Matrix4()
  private trailGeo = new T.BufferGeometry()
  private trailBuffer = new Float32Array(3 * 361)
  private trail: T.Line
  private trailN = 0
  private handleId = -1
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
  private mode: BadmintonCamera | undefined = 'court'
  private focus = new T.Vector3()
  private delta = new T.Vector3()
  private skirtId = -1
  static async create(canvas: HTMLCanvasElement, meta: RenderMeta) {
    const links = await Promise.all([loadLinks('g1'), loadLinks('g1-hands')])
    return new SideOnBadmintonView(canvas, meta, links)
  }
  private constructor(
    private canvas: HTMLCanvasElement,
    meta: RenderMeta,
    links: Awaited<ReturnType<typeof loadLinks>>[],
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.scene.background = new T.Color('#203453')
    const pmrem = new T.PMREMGenerator(this.renderer),
      env = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(env, 0.04).texture
    this.scene.environmentIntensity = 0.43
    env.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xf2f6ff, 0xbe9b77, 1.2))
    const key = new T.DirectionalLight(0xfff5e4, 2.25)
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
    for (const { part, visual, manifest } of links) {
      const seen = new Set<string>()
      let total = 0
      visual.traverse((obj) => {
        if (!(obj instanceof T.Mesh)) return
        const name = obj.name.split('__')[0]
        seen.add(name)
        const count = (obj.geometry.index?.count ?? obj.geometry.attributes.position.count) / 3
        total += count
        // The articulated wrists include their palm mounts and replace the
        // rigid G1 hand meshes as a unit. Every finger has its own body pose.
        if (part === 'g1' && name.endsWith('wrist_yaw_link')) return
        tris += count
        if (!visualGroups.has(name)) visualGroups.set(name, new T.Group())
        const mesh = obj.clone()
        const convert = (m: T.Material) => {
          const q = m.clone() as T.MeshStandardMaterial
          q.color.setHex(m.name === 'metal' ? 0xe1e5ea : 0x1c2229)
          q.roughness = m.name === 'metal' ? 0.38 : 0.65
          q.metalness = m.name === 'metal' ? 0.31 : 0.05
          if (/hand_(thumb_2|index_1|middle_1)_link$/.test(name)) {
            q.color.setHex(0x454e5a)
            q.roughness = 0.73
            q.metalness = 0.05
          }
          if (name === 'torso_link' && m.name === 'metal') {
            q.color.setHex(0x245397)
            q.roughness = 0.68
            q.metalness = 0.03
          }
          return q
        }
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
        mesh.castShadow = mesh.receiveShadow = true
        visualGroups.get(name)!.add(mesh)
      })
      if (manifest.renderedBodies.some((name) => !seen.has(name)) || total !== manifest.visualTriangles)
        throw Error('Official body visual does not match pinned source')
    }
    let palmCount = 0,
      fingerCount = 0
    for (const [name, group] of visualGroups) {
      if (name.endsWith('wrist_yaw_link')) palmCount++
      if (name.includes('_hand_')) fingerCount++
      const id = names.get(name)
      if (!id) throw Error('Missing actual robot body ' + name)
      if (name === 'torso_link') addVisor(group)
      const away = group.clone()
      if (name === 'torso_link')
        away.traverse((child) => {
          if (!(child instanceof T.Mesh)) return
          function recolor(material: T.MeshStandardMaterial) {
            if (material.color?.getHex() !== 0x245397) return material
            const tint = material.clone()
            tint.color.setHex(0xd96536)
            return tint
          }
          child.material = Array.isArray(child.material)
            ? child.material.map(recolor)
            : recolor(child.material)
        })
      this.awayBodies.set(id, away)
      this.opponent.add(away)
      this.bodyGroups.set(id, group)
      this.scene.add(group)
    }
    this.pelvis = this.bodyGroups.get(names.get('pelvis')!)!
    // A soft occlusion under the sole supplements the angled light's cast shadow.
    const contact = new T.CircleGeometry(1, 24)
    const colors = new Float32Array(contact.attributes.position.count * 4)
    colors[3] = 1
    contact.setAttribute('color', new T.BufferAttribute(colors, 4))
    for (const side of ['left', 'right']) {
      const id = names.get(side + '_ankle_roll_link')!
      for (const [bodies, parent] of [
        [this.bodyGroups, this.scene],
        [this.awayBodies, this.opponent],
      ] as const) {
        const material = new T.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthWrite: false,
        })
        const shadow = new T.Mesh(contact, material)
        shadow.scale.set(0.17, 0.09, 1)
        this.footShadows.push({ ankle: bodies.get(id)!, shadow })
        parent.add(shadow)
      }
    }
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
        if (g.name === 'shuttle_skirt') this.skirtId = g.id
        this.dynamic.set(g.id, detail)
        this.scene.add(detail)
        continue
      }
      const floor = g.name === 'floor',
        isNet = g.name === 'net',
        ball = g.name === 'shuttle_cork'
      if (ball) {
        const mesh = cork(g.size[0])
        mesh.traverse((obj) => {
          obj.castShadow = true
        })
        this.ballId = g.id
        this.dynamic.set(g.id, mesh)
        this.scene.add(mesh)
        continue
      }
      const color = new T.Color(g.rgba[0], g.rgba[1], g.rgba[2])
      const material = new T.MeshStandardMaterial({
        color,
        roughness: 0.48,
        transparent: isNet,
        opacity: isNet ? 0.025 : 1,
        depthWrite: !isNet,
      })
      if (g.name === 'racket_handle') material.color.setHex(0x1a2738)
      if (g.name === 'racket_shaft') material.color.setHex(0x203348)
      if (floor) {
        material.map = maple(9.6, 16.8)
        material.color.set(0xffffff)
      }
      const mesh = new T.Mesh(floor ? new T.PlaneGeometry(9.6, 16.8) : geometry(g.type, g.size), material)
      mesh.castShadow = !floor && !isNet
      mesh.receiveShadow = true
      if (g.name === 'racket_handle') {
        this.handleId = g.id
        wrapHandle(mesh, g.size)
      }
      if (isNet) this.netDetail(mesh, g.size)
      this.dynamic.set(g.id, mesh)
      this.scene.add(mesh)
    }
    if (
      fingerCount !== 14 ||
      palmCount !== 2 ||
      this.ballId < 0 ||
      this.skirtId < 0 ||
      meta.fingerBodies !== 14
    )
      throw Error('Actual articulated palms/fingers not represented')
    for (const { name, id } of meta.geoms) {
      if (!name.startsWith('racket_') || !this.dynamic.has(id)) continue
      const item = this.dynamic.get(id)!.clone()
      this.awayRacket.set(id, item)
      this.opponent.add(item)
    }
    this.opponent.visible = false
    this.scene.add(this.opponent)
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
    this.camera.position.set(-2.6, -2.15, 1.78)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(0, 0.8, 0.91)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.12
    this.orbit.minDistance = 1.35
    this.orbit.maxDistance = 21
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.025
    this.orbit.addEventListener('start', () => {
      this.cameraMove = undefined
      this.mode = undefined
      this.orbit.minDistance = 0.09
    })
    this.orbit.addEventListener('change', () => {
      this.drawDirty = true
    })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas.parentElement!)
    this.resize()
  }
  private room() {
    courtWalls(this.scene, 4.8, 8.4)
    const paint = mat(0xfffdf4, 0.86)
    const court = new T.Mesh(new T.PlaneGeometry(6.65, 13.95), mat(0x24685d, 0.78))
    court.position.set(0.5, 1, 0.001)
    court.receiveShadow = true
    this.scene.add(court)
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
        new T.LineBasicMaterial({ color: 0x14263a, transparent: true, opacity: 0.55 }),
      ),
    )
    const tape = new T.Mesh(new T.BoxGeometry(0.025, 2 * a, 0.04), mat(0xeff1ea))
    tape.position.z = b - 0.02
    mesh.add(tape)
  }
  private pose(frame: Pose, bodies: Map<number, T.Group>, geoms: Map<number, T.Object3D>) {
    for (const [id, group] of bodies) {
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
    for (const [id, mesh] of geoms) {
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
  }
  update(frame: Frame) {
    this.pose(frame, this.bodyGroups, this.dynamic)
    this.opponent.visible = !!frame.opponent
    if (frame.opponent) this.pose(frame.opponent, this.awayBodies, this.awayRacket)
    for (const { ankle, shadow } of this.footShadows) {
      if (!shadow.parent?.visible) continue
      this.delta.set(0.04, 0, 0).applyQuaternion(ankle.quaternion)
      shadow.position.addVectors(ankle.position, this.delta)
      shadow.material.opacity = 0.46 * Math.exp(-28 * Math.max(0, shadow.position.z - 0.035))
      shadow.position.z = 0.004
      shadow.rotation.z = Math.atan2(this.delta.y, this.delta.x)
    }
    if (this.drill !== frame.drill) {
      this.drill = frame.drill
      this.canvas.dataset.players = String(frame.opponent ? 2 : 1)
      this.canvas.dataset.actualFingerBodies = String(frame.opponent ? 28 : 14)
      this.canvas.dataset.actualPalms = String(frame.opponent ? 4 : 2)
      this.canvas.dataset.mappedCadBodies = String(frame.opponent ? 88 : 44)
      if (this.mode) this.setCamera(this.mode, false)
    }
    if (this.mode === 'shuttle' || this.mode === 'grip-camera') this.followEquipment()
    if (this.mode === 'player' && frame.opponent) {
      // Track only floor travel. The player should still rise and dip in frame.
      const target = this.cameraMove?.toTarget ?? this.orbit.target
      this.delta.set(this.pelvis.position.x - target.x, this.pelvis.position.y + 0.28 - target.y, 0)
      const eye = this.cameraMove?.to ?? this.camera.position
      eye.add(this.delta)
      target.add(this.delta)
    }
    if (frame.time < this.lastTime) {
      this.trailN = 0
      this.trailGeo.setDrawRange(0, 0)
    }
    if (this.trailN === 361) {
      this.trailBuffer.copyWithin(0, 3)
      this.trailN--
    }
    if (frame.time > this.lastTime) {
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
  private followEquipment() {
    const center =
      this.mode === 'shuttle'
        ? this.focus
            .copy(this.dynamic.get(this.ballId)!.position)
            .lerp(this.dynamic.get(this.skirtId)!.position, 0.52)
        : this.dynamic.get(this.handleId)!.position
    this.delta.subVectors(center, this.orbit.target)
    this.camera.position.add(this.delta)
    this.orbit.target.copy(center)
  }
  setCamera(mode: BadmintonCamera, animate = true) {
    this.mode = mode
    this.cameraMove = undefined
    this.orbit.minDistance = 0.09
    if (mode === 'shuttle' || mode === 'grip-camera') {
      this.followEquipment()
      const offset =
        mode === 'shuttle' ? new T.Vector3(-0.11, -0.19, 0.065) : new T.Vector3(-0.24, -0.465, 0.15)
      this.camera.position
        .copy(this.orbit.target)
        .addScaledVector(offset, Math.max(1, 0.92 / this.camera.aspect))
      this.orbit.update()
      this.drawDirty = true
      return
    }
    const map: Record<Exclude<BadmintonCamera, 'shuttle' | 'grip-camera'>, [number[], number[]]> = {
      wide: [[...COURT_CAMERA.position], [...COURT_CAMERA.target]],
      court: [
        [-2.32, -1.88, 2.06],
        [-0.07, 0.77, 0.91],
      ],
      player: [
        [-1.25, -0.32, 1.12],
        [-0.265, 0.64, 0.91],
      ],
      top: [
        [0.51, 1, 15.4],
        [0.5, 1, 0],
      ],
    }
    let minAspect = 0.92
    if (this.drill === 'rally') {
      // Looking down the court on narrow screens leaves room for both players
      // to split wide without continually panning or zooming during the point.
      const portrait = this.camera.aspect < 1.12
      const baseline = mode === 'court' ? portrait : !portrait
      if (mode === 'court' || mode === 'wide') {
        minAspect = baseline ? 0.7 : 1.56
        map[mode] = baseline
          ? [
              [0.5, -8.25, 6.65],
              [0.5, -0.23, 1.05],
            ]
          : [
              [-6.69, -1.12, 3.35],
              [0.5, 0.85, 1.1],
            ]
      } else if (mode === 'player') {
        const { x, y } = this.pelvis.position
        map.player = [
          [x + 3.25, y + 0.6, 1.7],
          [x, y + 0.28, 0.9],
        ]
      } else {
        minAspect = portrait ? 0.6 : 1.68
        map.top = [portrait ? [0.5, 0.99, 15] : [0.49, 1, 9.5], [0.5, 1, 0]]
      }
    } else if (this.drill) {
      if (mode === 'court') minAspect = 1.39
      map.court = [
        [-5.5, -1.29, 2.65],
        [0.4, 1.24, 1.07],
      ]
      map.player = [
        [2.62, -1.72, 1.54],
        [0.35, -0.32, 0.88],
      ]
      map.top = [
        [0.5, 1, 10],
        [0.5, 1, 0],
      ]
    }
    const [p, t] = map[mode]
    const target = new T.Vector3(...t)
    const eye = new T.Vector3(...p)
    eye
      .sub(target)
      .multiplyScalar(Math.max(1, minAspect / this.camera.aspect))
      .add(target)
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera.position.copy(eye)
      this.orbit.target.copy(target)
      this.orbit.update()
      this.drawDirty = true
      return
    }
    this.cameraMove = {
      from: this.camera.position.clone(),
      to: eye,
      fromTarget: this.orbit.target.clone(),
      toTarget: target,
      start: performance.now(),
    }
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
    if (this.mode) this.setCamera(this.mode, false)
    this.drawDirty = true
  }
  render(now: number) {
    if (this.cameraMove) {
      const f = Math.max(0, Math.min(1, (now - this.cameraMove.start) / 350)),
        e = f * f * (3 - 2 * f)
      this.camera.position.lerpVectors(this.cameraMove.from, this.cameraMove.to, e)
      this.orbit.target.lerpVectors(this.cameraMove.fromTarget, this.cameraMove.toTarget, e)
      if (f === 1) {
        this.cameraMove = undefined
      }
      this.drawDirty = true
    }
    if (this.orbit.update()) this.drawDirty = true
    if (this.drawDirty) {
      // Resolve the painted lines above the mat without clipping a close-up grip.
      const near = this.orbit.getDistance() < 1.35 ? 0.015 : 0.09
      if (near !== this.camera.near) {
        this.camera.near = near
        this.camera.updateProjectionMatrix()
      }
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
        for (const m of Array.isArray(material) ? material : [material]) {
          m.map?.dispose()
          m.dispose()
        }
      }
    })
    this.scene.environment?.dispose()
    this.renderer.dispose()
  }
}
