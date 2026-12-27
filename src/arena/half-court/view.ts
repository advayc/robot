import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { BasketNet } from '../humanoid/net'
import { maple } from '../humanoid/court'
import { addVisor, jersey, ballSkin, playerLinks, type G1Visual } from '../humanoid/gym'
import { arc, board, ease, HalfCourt, radius, rim, ring } from './game'
import { Athlete } from './rig'

const V = T.Vector3
export type Angle = 'Court' | 'Follow' | 'Rim' | 'Overhead'
function texture(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}
function mat(color: number) {
  return new T.MeshStandardMaterial({ color, roughness: 0.62 })
}

function hardwood() {
  const grain = maple(22, 20)
  const floor = texture(2816, 2560, (c) => {
    const board = grain.image
    for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) c.drawImage(board, i * 512, j * 512, 512, 512)
    c.translate(17 * 128, 10 * 128)
    c.scale(128, 128)
    c.lineWidth = 0.05
    c.strokeStyle = '#fcf6e1'
    c.fillStyle = '#192d48'
    c.beginPath()
    c.rect(-17, -10, 22, 20)
    c.rect(-12.75, -7.62, 14.325, 15.24)
    c.fill('evenodd')
    c.save()
    c.translate(1.575, -7.62)
    c.fillStyle = '#294973'
    c.fillRect(-5.79, 5.18, 5.79, 4.88)
    c.strokeRect(-5.79, 5.18, 5.79, 4.88)
    c.restore()
    c.strokeRect(-12.75, -7.62, 14.325, 15.24)
    const circle = (x: number, r: number, start = 0, end = Math.PI * 2) => {
      c.beginPath()
      c.arc(x, 0, r, start, end)
      c.stroke()
    }
    circle(-4.215, 1.829, Math.PI / 2, Math.PI * 1.5)
    c.setLineDash([0.33, 0.26])
    circle(-4.215, 1.829, -Math.PI / 2, Math.PI / 2)
    c.setLineDash([])
    circle(0, 1.22, Math.PI / 2, Math.PI * 1.5)
    circle(-12.75, 1.83, -Math.PI / 2, Math.PI / 2)
    const theta = Math.asin(6.706 / arc)
    circle(0, arc, Math.PI - theta, Math.PI + theta)
    for (const side of [-1, 1]) {
      c.beginPath()
      c.moveTo(1.575, side * 6.706)
      c.lineTo(-Math.cos(theta) * arc, side * 6.706)
      c.stroke()
      for (const line of [-0.59, -1.52, -2.43, -3.36]) {
        c.beginPath()
        c.moveTo(line, side * 2.44)
        c.lineTo(line, side * 2.61)
        c.stroke()
      }
      c.save()
      c.translate(-4.8, side * 8.21)
      if (side < 0) c.rotate(Math.PI)
      c.fillStyle = '#dce7f6'
      c.textAlign = 'center'
      c.scale(0.01, 0.01)
      c.font = 'bold 42px sans-serif'
      c.fillText('R O B O T     /     A R E N A', 0, 9)
      c.restore()
    }
    c.save()
    c.translate(2.42, 0)
    c.rotate(-Math.PI / 2)
    c.scale(0.01, 0.01)
    c.textAlign = 'center'
    c.fillStyle = '#f7f5ee'
    c.font = '900 78px sans-serif'
    c.fillText('H A L F   C O U R T', 0, 0)
    c.restore()
  })
  grain.dispose()
  return floor
}
function court(scene: T.Scene) {
  const floor = new T.Mesh(
    new T.PlaneGeometry(22, 20),
    new T.MeshStandardMaterial({ map: hardwood(), roughness: 0.64 }),
  )
  floor.position.x = -6
  scene.add(floor)
  function box(w: number, l: number, h: number, x: number, y: number, z: number, color: number) {
    const b = new T.Mesh(new T.BoxGeometry(w, l, h), mat(color))
    b.position.set(x, y, z)
    scene.add(b)
    return b
  }
  // Raked bleachers, an illuminated ribbon and padded baseline.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      box(24, 0.85, 0.48, -6, side * (10 + i * 0.83), i * 0.47 + 0.22, i % 2 ? 0x243854 : 0x21334f)
      box(24, 0.078, 0.046, -6, side * (9.59 + i * 0.83), i * 0.47 + 0.47, 0x536c88)
    }
    box(24, 0.2, 5, -6, side * 14.9, 4.75, 0x152435)
    box(24, 0.16, 0.085, -6, side * 14.75, 3.42, 0x97aec7)
    const ad = texture(2048, 96, (c) => {
      c.fillStyle = '#0f223b'
      c.fillRect(0, 0, 2048, 96)
      for (let i = 0; i < 5; i++) {
        c.fillStyle = i % 2 ? '#ff814b' : '#edf3fb'
        c.font = 'bold 45px sans-serif'
        c.fillText(i % 2 ? '3  ×  3' : 'robot', i * 410 + 96, 60)
        c.fillRect(i * 410 + 48, 25, 6, 42)
      }
    })
    const led = new T.Mesh(new T.PlaneGeometry(22, 0.86), new T.MeshBasicMaterial({ map: ad }))
    led.position.set(-6, side * 9.46, 0.47)
    led.rotation.set(Math.PI / 2, 0, side === 1 ? 0 : Math.PI, 'ZXY')
    scene.add(led)
  }
  const wall = box(0.25, 30, 8, 5, 0, 4, 0x1c304c)
  wall.material.side = T.FrontSide
  for (let i = -10; i <= 10; i++) {
    box(0.05, 0.9, 2.64, 4.82, i, 1.32, 0x253e5f)
    box(0.04, 0.75, 0.12, 4.8, i, 3.91, 0xadd2ef)
  }
  box(0.44, 0.7, 2.52, 2.84, 0, 1.26, 0x233e62)
  box(2.54, 0.25, 0.22, 1.73, 0, 2.59, 0x253248)
  box(0.12, 0.24, 1.04, 0.53, 0, 3, 0x354562)
  const glass = box(0.028, 1.83, 1.07, board + 0.014, 0, 3.43, 0xb0d8fa)
  Object.assign(glass.material, { transparent: true, opacity: 0.27, depthWrite: false })
  for (const sign of [-1, 1]) {
    box(0.032, 0.036, 1.07, board, sign * 0.897, 3.43, 0xe9eff3)
    box(0.032, 1.83, 0.036, board, 0, 3.43 + sign * 0.517, 0xe9eff3)
    box(0.016, 0.035, 0.455, board - 0.022, sign * 0.287, 3.295, 0xffffff)
    box(0.016, 0.61, 0.035, board - 0.022, 0, 3.295 + sign * 0.21, 0xffffff)
  }
  box(0.095, 1.85, 0.086, board, 0, 2.89, 0x274875)
  box(0.155, 0.134, 0.035, board - 0.074, 0, rim - 0.01, 0xee5521)
  const hoop = new T.Mesh(new T.TorusGeometry(ring, 0.012, 12, 80), mat(0xff511b))
  hoop.position.z = rim
  scene.add(hoop)
  const net = new BasketNet(ring, 0.081)
  net.mesh.position.z = rim
  scene.add(net.mesh)
  return net
}
export class CourtView {
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(39, 1, 0.03, 70)
  private renderer: T.WebGLRenderer
  private orbit: OrbitControls
  private athletes: Athlete[]
  private net: BasketNet
  private lastBall = new V()
  private spinAxis = new V(0, 1, 0)
  private lastSpin = 0
  private ball = new T.Mesh(
    new T.SphereGeometry(radius, 44, 32),
    new T.MeshStandardMaterial({ map: ballSkin(), roughness: 0.79 }),
  )
  private shadows: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>[] = []
  private auto = true
  private angle: Angle = 'Court'
  private trail = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffda98 }))
  private history: T.Vector3[] = []
  private lastTime = -1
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
    this.scene.environmentIntensity = 0.42
    pm.dispose()
    env.dispose()
    this.scene.background = new T.Color(0x142239)
    this.scene.fog = new T.Fog(0x20344c, 17, 36)
    this.scene.add(new T.HemisphereLight(0xf3f8ff, 0xe2ad85, 1.16))
    const sun = new T.DirectionalLight(0xfff8f1, 2.26)
    sun.position.set(-2, -6, 10)
    this.scene.add(sun)
    this.net = court(this.scene)
    const parts = playerLinks(visual, manifest)
    this.athletes = game.players.map((p) => {
      const athlete = new Athlete(parts)
      const torso = athlete.links.get('torso_link')!
      jersey(torso, p.team, p.id + 1)
      addVisor(torso)
      return athlete
    })
    for (const a of this.athletes) this.scene.add(a.group)
    this.scene.add(this.ball, this.trail)
    const shade = texture(128, 128, (c) => {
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
    this.orbit.maxDistance = 32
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
      this.draw()
    }).observe(canvas)
    this.resize()
  }
  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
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
  // Project each player, the glass and the ball onto the camera axes.
  // Ease the dolly inward, but leave enough room for a rapid cut or lob.
  private frameCourt(game: HalfCourt, back: T.Vector3, easeZoom: number) {
    const right = new V(-back.y, back.x, 0).normalize()
    const up = new V().crossVectors(back, right)
    const tan = Math.tan(T.MathUtils.degToRad(this.camera.fov / 2))
    const delta = new V()
    let minimum = 9
    const fit = (position: T.Vector3, z: number, pad: number) => {
      delta.copy(position).sub(this.orbit.target)
      delta.z += z
      const x = (Math.abs(delta.dot(right)) + pad) / this.camera.aspect
      const y = Math.abs(delta.dot(up)) + pad
      minimum = Math.max(minimum, delta.dot(back) + Math.max(x, y) / tan)
    }
    for (const player of game.players) {
      fit(player.pos, player.jump, 0.33)
      fit(player.pos, 2.1 + player.jump, 0.42)
    }
    fit(game.ball.pos, 0, 0.34)
    for (const side of [-1, 1]) fit(new V(board, side * 0.92, 4), 0, 0.17)
    const distance = T.MathUtils.lerp(this.orbit.getDistance(), minimum * 1.06, easeZoom)
    this.camera.position.copy(this.orbit.target).addScaledVector(back, Math.max(minimum, distance))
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
      shadow.material.opacity = 0.53 - 0.29 * player.jump
      for (let k = 0; k < 2; k++) {
        const contact = this.shadows[6 + player.id * 2 + k]
        const foot = a.links.get((k ? 'right' : 'left') + '_ankle_roll_link')!
        contact.position.copy(foot.position).applyQuaternion(a.group.quaternion).add(player.pos)
        contact.material.opacity = 0.9 * (1 - ease((contact.position.z - 0.07) / 0.29))
        contact.position.z = 0.003
        contact.rotation.z = player.yaw
        contact.scale.set(0.63, 0.34, 1)
      }
    }
    const ground = this.shadows[18]
    ground.position.set(p.x, p.y, 0.003)
    ground.scale.setScalar(0.36 + 0.22 * p.z)
    ground.material.opacity = 0.88 / (1 + p.z * 0.82)
    // Sample between rendered frames to keep the actual crossing visible
    // even when the ball traverses the whole net in one frame.
    if (reset || elapsed > 0.25) this.net.reset()
    else if (elapsed > 0 && clock - game.madeAt < 2) {
      const n = Math.ceil(elapsed * 120)
      const point = new V()
      for (let i = 1; i <= n; i++) {
        point.lerpVectors(this.lastBall, p, i / n)
        this.net.step(point.x, point.y, point.z - rim, radius, elapsed / n)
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
    if (this.auto) {
      const aspect = this.camera.aspect
      const factor = fresh ? 1 : 1 - Math.exp(-Math.max(0, elapsed) * 5)
      if (this.angle === 'Court' || this.angle === 'Overhead') {
        const target = new V()
        for (const player of players) target.add(player.pos)
        target.multiplyScalar(0.63 / players.length).addScaledVector(p, 0.14)
        target.z = 1.26 + 0.17 * Math.max(0, p.z - 2)
        this.orbit.target.lerp(target, factor)
        const boom =
          this.angle === 'Court'
            ? new V(-0.23, -1, 0.47 + 0.24 * ease(1.2 - aspect))
            : new V(0, -0.001, 1)
        this.frameCourt(game, boom.normalize(), fresh ? 1 : 1 - Math.exp(-Math.max(0, elapsed) * 2))
      } else {
        const target = new V(-0.98, 0, 2.25)
        const offset = new V(-1.53, -4.15, 1.11)
        if (this.angle === 'Follow') {
          const player = game.handler
          target.copy(player.pos).lerp(p, 0.43)
          target.z = 1.25 + 0.49 * Math.max(0, p.z - 1.45)
          const angle = 0.74 * Math.sin(player.yaw)
          const distance = 4.55 + 0.5 * Math.min(6, p.distanceTo(player.pos))
          offset.set(Math.sin(angle - 0.17), -Math.cos(angle - 0.17), 0.18).multiplyScalar(distance)
        }
        if (aspect < 1.16) offset.multiplyScalar(Math.min(1.65, 1.16 / aspect))
        this.orbit.target.lerp(target, factor)
        this.camera.position.lerp(offset.add(target), factor)
      }
      this.orbit.update()
    }
    this.draw()
  }
}
