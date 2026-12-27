import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { BasketNet } from '../humanoid/net'
import { maple } from '../humanoid/court'
import { canvasTexture } from '../view'
import { addVisor, jersey, ballSkin, playerLinks, type G1Visual } from '../humanoid/gym'
import { arc, board, ease, HalfCourt, radius, rim, ring } from './game'
import { Athlete } from './rig'

const V = T.Vector3
export type Angle = 'Court' | 'Follow' | 'Rim' | 'Overhead'
function mat(color: number) {
  return new T.MeshStandardMaterial({ color, roughness: 0.62 })
}

function hardwood() {
  const grain = maple(22, 20)
  // Court coordinates in metres from the hoop. Bake the inlays and all
  // painted areas into the maple so lines don't flicker at shallow angles.
  const floor = canvasTexture(2200, 2000, (c) => {
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 5; j++) c.drawImage(grain.image, i * 400, j * 400, 400, 400)
    c.translate(1700, 1000)
    c.scale(100, 100)
    const blue = '#112b45',
      white = '#fff5df'
    const theta = Math.asin(6.706 / arc)
    c.fillStyle = blue
    c.beginPath()
    c.rect(-17, -10, 22, 20)
    c.rect(-12.75, -7.62, 14.325, 15.24)
    c.fill('evenodd')
    c.fillStyle = '#7d380833'
    c.fillRect(-12.75, -7.62, 14.325, 15.24)
    c.beginPath()
    c.moveTo(1.575, 6.706)
    c.arc(0, 0, arc, Math.PI - theta, Math.PI + theta)
    c.lineTo(1.575, -6.706)
    c.fillStyle = '#ffe09e4d'
    c.fill()
    c.strokeStyle = blue
    c.lineWidth = 0.062
    c.stroke()
    c.fillStyle = '#154568ed'
    c.fillRect(-4.215, -2.44, 5.79, 4.88)
    c.lineWidth = 0.05
    c.strokeStyle = white
    c.strokeRect(-4.215, -2.44, 5.79, 4.88)
    c.strokeRect(-12.75, -7.62, 14.325, 15.24)
    const circle = (x: number, r: number, start: number, end: number) => {
      c.beginPath()
      c.arc(x, 0, r, start * Math.PI, end * Math.PI)
      c.stroke()
    }
    circle(-4.215, 1.829, 0.5, 1.5)
    c.setLineDash([0.33, 0.26])
    circle(-4.215, 1.829, -0.5, 0.5)
    c.setLineDash([])
    circle(0, 1.22, 0.5, 1.5)
    circle(-12.75, 1.83, -0.5, 0.5)
    for (const side of [-1, 1]) {
      c.fillStyle = white
      for (const x of [-0.59, -1.52, -2.43, -3.36]) c.fillRect(x, side * 2.44, 0.05, side * 0.17)
      c.fillRect(0, side * 1.195, board, side * 0.05)
      c.fillRect(-9.1, side * 7.62, 0.05, side * 0.3)
      c.fillStyle = '#ff8050'
      c.fillRect(-12.75, side * 7.7, 14.325, side * 0.052)
      c.save()
      c.translate(2.22, 4.5 * side)
      c.rotate(-Math.PI / 2)
      c.scale(0.01, 0.01)
      c.font = '900 62px sans-serif'
      c.textAlign = 'center'
      c.fillStyle = white
      c.fillText('3  ×  3', 0, 0)
      c.restore()
    }
    const light = c.createRadialGradient(-4, 0, 1, -4, 0, 12)
    light.addColorStop(0, '#ffda9c11')
    light.addColorStop(0.6, '#58280a08')
    light.addColorStop(1, '#03152877')
    c.fillStyle = light
    c.fillRect(-17, -10, 22, 20)
  })
  grain.dispose()
  return floor
}

// The four inward-facing sections share a strip of raked seats. A camera
// outside the bowl can see through the back of its own sideline.
function stands(scene: T.Scene) {
  const map = canvasTexture(512, 768, (c) => {
    c.fillStyle = '#081326'
    c.fillRect(0, 0, 512, 768)
    for (let row = 0; row < 10; row++) {
      const y = 150 + row * 54
      const seat = c.createLinearGradient(0, y, 0, y + 40)
      seat.addColorStop(0, '#476280')
      seat.addColorStop(0.14, '#243c5b')
      seat.addColorStop(1, '#101c35')
      c.fillStyle = seat
      for (let col = 0; col < 10; col++) {
        c.beginPath()
        c.roundRect(4 + col * 43, y, 40, 42, 7)
        c.fill()
      }
      c.fillStyle = '#324b64'
      c.fillRect(438, y + 38, 70, 4)
      c.fillStyle = '#e59a5666'
      c.fillRect(441, y + 38, 6, 3)
    }
    const falloff = c.createLinearGradient(0, 0, 0, 712)
    falloff.addColorStop(0, '#071122')
    falloff.addColorStop(1, '#07112239')
    c.fillStyle = falloff
    c.fillRect(0, 0, 512, 768)
    c.fillStyle = '#31658c'
    c.fillRect(0, 692, 512, 3)
    c.fillStyle = '#132a48'
    c.fillRect(0, 698, 512, 70)
    c.fillStyle = '#101d31'
    c.fillRect(0, 698, 2, 70)
    c.transform(1, 0, -0.54, 1, 406, 0)
    for (let i = 0; i < 10; i++) {
      c.fillStyle = i < 3 ? '#f47747' : '#345a7e'
      c.fillRect(i * 16, 698, 11, 70)
    }
  })
  map.wrapS = T.RepeatWrapping
  const material = new T.MeshBasicMaterial({ map })
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]
  for (let side = 0; side < 4; side++) {
    const a = corners[side],
      b = corners[(side + 1) % 4]
    const positions: number[] = [],
      uv: number[] = [],
      indices: number[] = []
    // Subdivide the rake so each seat stays square across the tapered ends.
    const columns = 20
    for (let row = -1; row <= 10; row++) {
      const t = Math.max(0, row / 10)
      for (let col = 0; col <= columns; col++) {
        const x = T.MathUtils.lerp(a[0], b[0], col / columns)
        const y = T.MathUtils.lerp(a[1], b[1], col / columns)
        const i = positions.length / 3
        const below = i - columns - 1
        positions.push(-6 + x * (11 + 6 * t), y * (10 + 6 * t), row < 0 ? 0 : 0.92 + 6.48 * t)
        uv.push((5 * col) / columns, row < 0 ? 0 : 0.1 + 0.9 * t)
        if (row >= 0 && col) indices.push(below - 1, i - 1, below, below, i - 1, i)
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(indices)
    scene.add(new T.Mesh(geo, material))
  }
}

// Draw the six CAD models only once. The light sees one inexpensive batch
// of ellipsoids fitted to the dimensions and live transform of each link.
function playerShadows(scene: T.Scene, parts: Map<string, T.Group>, athletes: Athlete[]) {
  const links = Array.from(parts, ([name, part]) => {
    const box = new T.Box3().setFromObject(part)
    const local = new T.Matrix4()
      .scale(box.getSize(new V()).multiplyScalar(0.5))
      .setPosition(box.getCenter(new V()))
    return { name, local }
  })
  const casters = new T.InstancedMesh(
    new T.SphereGeometry(1, 8, 6),
    new T.MeshBasicMaterial(),
    parts.size * athletes.length,
  )
  casters.instanceMatrix.setUsage(T.DynamicDrawUsage)
  casters.castShadow = true
  casters.frustumCulled = false
  casters.layers.set(1)
  scene.add(casters)
  const matrix = new T.Matrix4()
  return () => {
    let i = 0
    for (const athlete of athletes) {
      athlete.group.updateMatrixWorld()
      for (const { name, local } of links) {
        matrix.multiplyMatrices(athlete.links.get(name)!.matrixWorld, local)
        casters.setMatrixAt(i++, matrix)
      }
    }
    casters.instanceMatrix.needsUpdate = true
  }
}

function court(scene: T.Scene) {
  const floor = new T.Mesh(
    new T.PlaneGeometry(22, 20),
    new T.MeshStandardMaterial({ map: hardwood(), roughness: 0.48 }),
  )
  floor.position.x = -6
  floor.receiveShadow = true
  scene.add(floor)
  stands(scene)
  function box(w: number, l: number, h: number, x: number, y: number, z: number, color: number) {
    const b = new T.Mesh(new T.BoxGeometry(w, l, h), mat(color))
    b.position.set(x, y, z)
    b.castShadow = b.receiveShadow = true
    scene.add(b)
    return b
  }
  const padding = 0x12395c,
    steel = 0x273547,
    orange = 0xff5721
  box(1.92, 1.2, 0.34, 3.4, 0, 0.17, padding)
  box(0.58, 0.82, 2.52, 2.84, 0, 1.26, padding)
  box(0.055, 0.84, 1.54, 2.54, 0, 1.03, 0x266088)
  box(2.54, 0.25, 0.22, 1.73, 0, 2.59, steel)
  box(0.12, 0.24, 1.04, 0.53, 0, 3, steel)
  const glass = box(0.028, 1.83, 1.07, board + 0.014, 0, 3.43, 0xaddaf4)
  glass.castShadow = false
  Object.assign(glass.material, { transparent: true, opacity: 0.2, roughness: 0.15, depthWrite: false })
  for (const sign of [-1, 1]) {
    box(1.32, 0.065, 0.07, 1, sign * 0.13, 2.99, steel).rotation.y = 0.67
    box(0.032, 0.036, 1.07, board, sign * 0.897, 3.43, 0xe9eff3)
    box(0.032, 1.83, 0.036, board, 0, 3.43 + sign * 0.517, 0xe9eff3)
    box(0.016, 0.035, 0.455, board - 0.022, sign * 0.287, 3.295, 0xffffff)
    box(0.016, 0.61, 0.035, board - 0.022, 0, 3.295 + sign * 0.21, 0xffffff)
    box(0.16, 0.016, 0.018, board - 0.077, sign * 0.049, rim - 0.055, orange).rotation.y = 0.42
  }
  box(0.095, 1.85, 0.086, board, 0, 2.89, padding)
  box(0.042, 0.185, 0.145, board - 0.03, 0, rim - 0.048, orange)
  box(0.155, 0.134, 0.026, board - 0.074, 0, rim - 0.009, orange)
  const hoop = new T.Mesh(new T.TorusGeometry(ring, 0.009, 12, 96), mat(orange))
  hoop.position.z = rim
  hoop.castShadow = true
  scene.add(hoop)
  const net = new BasketNet(ring, 0.081)
  net.mesh.position.z = rim
  Object.assign(net.mesh.material, { transparent: true, opacity: 0.78 })
  scene.add(net.mesh)
  return net
}
export class CourtView {
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(39, 1, 0.03, 70)
  private renderer: T.WebGLRenderer
  private orbit: OrbitControls
  private athletes: Athlete[]
  private updateShadows: () => void
  private net: BasketNet
  private netSpeed = 0
  private lastBall = new V()
  private spinAxis = new V(0, 1, 0)
  private lastSpin = 0
  private ball = new T.Mesh(
    new T.SphereGeometry(radius, 56, 40).rotateX(Math.PI / 2).rotateZ(-0.46),
    new T.MeshStandardMaterial({ map: ballSkin(), roughness: 0.62 }),
  )
  private shadows: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>[] = []
  private auto = true
  private angle: Angle = 'Court'
  private trail = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffda98 }))
  private history: T.Vector3[] = []
  private lastTime = -1
  private lastGame?: HalfCourt
  constructor(
    private canvas: HTMLCanvasElement,
    visual: T.Group,
    manifest: G1Visual,
    game: HalfCourt,
  ) {
    this.camera.up.set(0, 0, 1)
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.toneMapping = T.NeutralToneMapping
    const env = new RoomEnvironment(),
      pm = new T.PMREMGenerator(this.renderer)
    this.scene.environment = pm.fromScene(env, 0.04).texture
    this.scene.environmentIntensity = 0.36
    pm.dispose()
    env.dispose()
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.scene.background = new T.Color(0x071122)
    this.scene.fog = new T.Fog(0x0e2039, 22, 57)
    this.scene.add(new T.HemisphereLight(0xe6efff, 0xb69676, 0.81))
    const sun = new T.DirectionalLight(0xfffaf5, 2.18)
    sun.position.set(-7.5, -4.2, 12)
    sun.target.position.set(-4, 0, 0)
    sun.castShadow = true
    sun.shadow.camera.layers.enable(1)
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 24 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = 0.009
    sun.shadow.mapSize.set(1536, 1536)
    const fill = new T.DirectionalLight(0xccddff, 0.96)
    fill.position.set(2, 4, 6)
    this.ball.material.bumpMap = this.ball.material.map
    this.ball.material.bumpScale = 0.0016
    this.ball.castShadow = this.ball.receiveShadow = true
    this.scene.add(sun, sun.target, fill)
    this.net = court(this.scene)
    const parts = playerLinks(visual, manifest)
    for (const link of parts.values())
      link.traverse((mesh) => {
        mesh.castShadow = false
      })
    this.athletes = game.players.map((p) => {
      const athlete = new Athlete(parts)
      const torso = athlete.links.get('torso_link')!
      jersey(torso, p.team, p.id + 1)
      addVisor(torso)
      return athlete
    })
    for (const a of this.athletes) this.scene.add(a.group)
    this.updateShadows = playerShadows(this.scene, parts, this.athletes)
    this.scene.add(this.ball, this.trail)
    const shade = canvasTexture(128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
      g.addColorStop(0, '#071225c2')
      g.addColorStop(0.44, '#161b2a60')
      g.addColorStop(1, '#191f2b00')
      c.fillStyle = g
      c.fillRect(0, 0, 128, 128)
    })
    for (let i = 0; i < 19; i++) {
      const shadow = new T.Mesh(
        new T.PlaneGeometry(1, 1),
        new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }),
      )
      this.shadows.push(shadow)
      this.scene.add(shadow)
    }
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.minDistance = 1.35
    this.orbit.maxDistance = 48
    this.orbit.maxPolarAngle = Math.PI * 0.49
    this.orbit.addEventListener('start', () => {
      this.auto = false
    })
    this.orbit.addEventListener('change', () => {
      if (!this.auto) this.draw()
    })
    canvas.dataset.players = '6'
    canvas.dataset.mappedBodies = String(parts.size * 6)
    canvas.dataset.visualTriangles = String(manifest.visualTriangles * 6)
    new ResizeObserver(() => {
      this.resize()
      if (this.auto && this.lastGame) this.compose(this.lastGame, 0, true)
      this.draw()
    }).observe(canvas)
    this.resize()
  }
  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setPixelRatio(Math.min(1.65, devicePixelRatio))
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }
  setCamera(angle: Angle) {
    this.angle = angle
    this.auto = true
  }
  draw() {
    this.renderer.render(this.scene, this.camera)
  }
  // Frame in camera space so a wing near the lens is given more room than
  // a player at the same lateral distance on the far side of the paint.
  private compose(game: HalfCourt, elapsed: number, snap: boolean) {
    const { players, ball, handler, phase } = game
    const p = ball.pos,
      aspect = this.camera.aspect
    const wide = this.angle === 'Court' || this.angle === 'Overhead'
    const follow = this.angle === 'Follow'
    const target = new V()
    const carrier = handler.pos.clone()
    const portrait = ease(1.42 - aspect)
    const back =
      this.angle === 'Overhead'
        ? new V(0, -0.001, 1)
        : wide
          ? new V(-0.26, -1, 0.48 + 0.32 * portrait)
          : follow
            ? new V(-0.42, -1, 0.27 + 0.23 * portrait)
            : new V(-0.58, -1, 0.36 + 0.2 * portrait)
    back.normalize()
    if (wide) {
      for (const player of players) target.add(player.pos)
      target.multiplyScalar(0.63 / players.length).addScaledVector(p, 0.14)
      target.z = 1.28 + 0.17 * Math.max(0, p.z - 2)
    } else if (follow) {
      // Lead the pass toward its catcher before possession changes. Keep
      // the ground in view as the ball comes up from a low dribble.
      if (phase === 'swing') {
        const pass = game.shooter.pos.clone().sub(carrier)
        const along = p.clone().sub(carrier).dot(pass) / Math.max(0.01, pass.lengthSq())
        carrier.addScaledVector(pass, T.MathUtils.clamp(along, 0, 1))
      }
      if (phase === 'flight') carrier.lerp(p, ease((game.time - 0.12) / 0.46)).setZ(0)
      if (phase === 'rebound')
        carrier
          .copy(p)
          .setZ(0)
          .lerp(game.rebounder.pos, ease(game.time / 0.42))
      target.copy(carrier).lerp(p, phase === 'flight' ? 0.72 : 0.48)
      if (phase === 'swing') target.lerp(game.shooter.pos, 0.15)
      target.z = 1.3 + 0.46 * Math.max(0, p.z - 1.7)
    } else {
      target.set(-0.53, 0, 2.58).lerp(p, 0.41)
      target.z = 2.22 + 0.4 * Math.max(0, p.z - 2.3)
    }
    const response = snap ? 1 : 1 - Math.exp(-elapsed * (wide ? 4.6 : 7))
    const distance = this.orbit.getDistance()
    this.orbit.target.lerp(target, response)
    const right = new V(-back.y, back.x, 0).normalize()
    const up = new V().crossVectors(back, right)
    const delta = new V()
    const tan = Math.tan(T.MathUtils.degToRad(this.camera.fov / 2))
    let minimum = wide ? 9 : follow ? 5.25 : 4.4
    const fit = (position: T.Vector3, z: number, pad: number) => {
      delta.copy(position).sub(this.orbit.target)
      delta.z += z
      const x = (Math.abs(delta.dot(right)) + pad) / aspect
      const y = Math.abs(delta.dot(up)) + pad
      minimum = Math.max(minimum, delta.dot(back) + Math.max(x, y) / tan)
    }
    fit(p, 0, 0.32)
    if (wide)
      for (const player of players) {
        fit(player.pos, player.jump, 0.29)
        fit(player.pos, 2.1 + player.jump, 0.37)
      }
    if (follow) {
      fit(carrier, handler.jump, 0.29)
      fit(carrier, 2.1 + handler.jump, 0.37)
    }
    if (!follow) for (const side of [-1, 1]) fit(new V(board, side * 0.92, 4), 0, 0.18)
    if (!wide) {
      const range = Math.hypot(p.x, p.y)
      const basket = new V(0, 0, rim)
      if (!follow) fit(basket, 0, 0.41)
      else fit(basket.lerp(p, ease(range / 5)), 0, 0.45)
    }
    // Leave room in front of the shot. Ease both ends of the zoom but
    // never let its lag crop a faster-than-expected pass or a loose ball.
    const required = minimum
    if (phase === 'flight' || phase === 'rebound') {
      const lead = p.clone().addScaledVector(ball.velocity, 0.14)
      lead.z = Math.max(radius, lead.z)
      fit(lead, 0, 0.32)
    }
    const zoom = snap ? 1 : 1 - Math.exp(-elapsed * (distance < minimum ? 6 : 2.9))
    const actual = T.MathUtils.lerp(distance, minimum * 1.07, zoom)
    this.camera.position.copy(this.orbit.target).addScaledVector(back, Math.max(required, actual))
    this.orbit.update()
  }
  render(game: HalfCourt, trace: boolean, snap = false) {
    const { ball, clock, players } = game
    const elapsed = clock - this.lastTime
    const reset = elapsed < 0 || this.lastTime < 0
    const fresh = snap || reset
    this.lastTime = clock
    const p = ball.pos
    this.ball.position.copy(p)
    // Keep the spin axis through a bank, even as the velocity reverses.
    if (reset) {
      this.ball.quaternion.identity()
      this.spinAxis.set(0, 1, 0)
      this.lastSpin = 0
    }
    const v = ball.velocity
    if (!ball.boardHit && !ball.rimHit && v.x * v.x + v.y * v.y > 0.25)
      this.spinAxis.set(-v.y, v.x, 0).normalize()
    this.ball.rotateOnWorldAxis(this.spinAxis, ball.spin - this.lastSpin)
    this.lastSpin = ball.spin
    for (const player of players) {
      const a = this.athletes[player.id]
      a.pose(player, clock)
      const shadow = this.shadows[player.id]
      shadow.position.copy(player.pos)
      shadow.position.z = 0.002
      shadow.rotation.z = player.yaw
      shadow.scale.set(1.56, 0.94, 1)
      shadow.material.opacity = 0.31 / (1 + player.jump)
      for (let k = 0; k < 2; k++) {
        const contact = this.shadows[6 + player.id * 2 + k]
        const foot = a.links.get((k ? 'right' : 'left') + '_ankle_roll_link')!
        contact.position.set(1, 0, 0).applyQuaternion(foot.quaternion)
        contact.rotation.z = player.yaw + Math.atan2(contact.position.y, contact.position.x)
        contact.position
          .multiplyScalar(0.055)
          .add(foot.position)
          .applyQuaternion(a.group.quaternion)
          .add(player.pos)
        contact.material.opacity = 0.9 * (1 - ease((contact.position.z - 0.07) / 0.29))
        contact.position.z = 0.003
        contact.scale.set(0.63, 0.34, 1)
      }
    }
    const ground = this.shadows[18]
    ground.position.set(p.x, p.y, 0.003)
    ground.scale.setScalar(0.36 + 0.22 * p.z)
    ground.material.opacity = 0.88 / (1 + p.z * 0.82)
    // Sample between rendered frames to keep the actual crossing visible
    // even when the ball traverses the whole net in one frame.
    if (reset || elapsed > 0.25) {
      this.net.reset()
      this.net.mesh.scale.z = 1
      this.netSpeed = 0
    } else if (elapsed > 0 && clock - game.madeAt < 2) {
      const n = Math.ceil(elapsed * 120)
      const dt = elapsed / n
      const point = new V()
      for (let i = 1; i <= n; i++) {
        point.lerpVectors(this.lastBall, p, i / n)
        // Only a ball descending through the basket loads the cords. The
        // elastic return is visual and never changes the flight or score.
        const depth = rim - point.z
        const inside = ball.crossed && Math.hypot(point.x, point.y) < ring
        const load =
          inside && this.lastBall.z > p.z ? ease(depth / 0.19) * (1 - ease((depth - 0.35) / 0.17)) : 0
        const scale = this.net.mesh.scale
        this.netSpeed += ((1 + 0.13 * load - scale.z) * 780 - 23 * this.netSpeed) * dt
        scale.z += this.netSpeed * dt
        this.net.step(point.x, point.y, -depth / scale.z, inside ? radius : 0, dt)
      }
    }
    this.lastBall.copy(p)
    if (fresh || !trace || game.phase !== 'flight') this.history = []
    else if (elapsed > 0) {
      this.history.push(p.clone())
      if (this.history.length > 115) this.history.shift()
    }
    this.trail.visible = this.history.length > 1
    if (this.trail.visible) {
      const geo = this.trail.geometry
      if (!geo.hasAttribute('position'))
        geo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(345), 3))
      geo.setFromPoints(this.history)
      geo.setDrawRange(0, this.history.length)
      this.trail.frustumCulled = false
    }
    this.lastGame = game
    this.updateShadows()
    if (this.auto) this.compose(game, elapsed, fresh)
    this.draw()
  }
}
