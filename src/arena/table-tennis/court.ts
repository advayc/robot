import { courtDetail } from '../match/detail'
import * as T from 'three'
import { MatchCamera } from '../match/camera'
import { MatchAthlete } from '../match/athlete'
import { playerShadows } from '../match/shadows'
import { frame, unit } from '../match/ik'
import { addVenue } from '../side-on-badminton/venue'
import { arenaLight } from '../half-court/venue'
import { canvasTexture } from '../view'
import { TABLE } from './contract'
import { blade, edge, half } from './flight'
import type { PointPose } from './playback'

const V = T.Vector3
const material = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.7 })

function table(scene: T.Scene) {
  const { length, width, height, netHeight } = TABLE
  const steel = material(0x172741),
    white = material(0xfbfcf8),
    gold = material(0xf6b33b)
  const geometry = new T.BoxGeometry()
  const box = (x: number, y: number, z: number, w: number, d: number, h: number, mat: T.Material) => {
    const mesh = new T.Mesh(geometry, mat)
    mesh.position.set(x, y, z)
    mesh.scale.set(w, d, h)
    mesh.castShadow = mesh.receiveShadow = true
    scene.add(mesh)
    return mesh
  }
  box(0, 0, height - 0.045, length - 0.015, width - 0.015, 0.068, steel)
  box(0, 0, height - 0.0125, length, width, 0.025, material(0x104e85))
  box(0, 0, height + 0.0002, length, 0.003, 0.0003, white)
  for (const side of [-1, 1]) {
    box((half - 0.01) * side, 0, height + 0.0002, 0.02, width - 0.04, 0.0003, white)
    box(0, (edge - 0.01) * side, height + 0.0002, length, 0.02, 0.0003, white)
    box(0, (edge - 0.007) * side, 0.692, length - 0.012, 0.005, 0.005, gold)
    const y = side * (edge + netHeight)
    box(0, y, 0.772, 0.022, 0.022, 0.281, steel)
    box(0, side * 0.82, 0.68, 0.028, 0.2, 0.026, steel)
    box(0, side * 0.55, 0.158, 1.48, 0.055, 0.06, steel)
    for (const x of [-1, 1]) {
      box(0.74 * x, 0.55 * side, 0.37, 0.102, 0.066, 0.744, steel).rotation.y = x * 0.51
      box(0.74 * x, 0.55 * side, 0.37, 0.104, 0.068, 0.024, gold).rotation.y = x * 0.51
      box(0.59 * x, 0.55 * side, 0.035, 0.35, 0.107, 0.07, steel)
    }
  }
  const netLength = width + 2 * netHeight
  const net = canvasTexture(1024, 96, (c) => {
    c.fillStyle = '#0b172b'
    for (let x = 0; x < 1024; x += 8) c.fillRect(x, 0, 1.6, 96)
    for (let y = 0; y < 96; y += 8) c.fillRect(0, y, 1024, 1.6)
  })
  const panel = new T.Mesh(
    new T.PlaneGeometry(netLength, netHeight),
    new T.MeshBasicMaterial({ map: net, transparent: true, side: T.DoubleSide, depthWrite: false }),
  )
  panel.rotation.set(Math.PI / 2, 0, Math.PI / 2, 'ZXY')
  panel.position.z = height + netHeight / 2
  scene.add(panel)
  box(0, 0, height + netHeight - 0.006, 0.007, netLength, 0.012, white)
}

function arena(scene: T.Scene) {
  // The same bank of seating as the singles hall, turned to face our table.
  const stands = new T.Scene()
  const prepare = addVenue(stands)
  stands.scale.setScalar(0.56)
  stands.rotation.z = Math.PI / 2
  stands.position.set(0.56, -0.28, 0)
  scene.add(stands)
  const floor = canvasTexture(2048, 1200, (c) => {
    const pool = c.createRadialGradient(1024, 600, 20, 1024, 600, 1120)
    pool.addColorStop(0, '#c23e50')
    pool.addColorStop(0.62, '#a02540')
    pool.addColorStop(1, '#57172f')
    c.fillStyle = pool
    c.fillRect(0, 0, 2048, 1200)
    c.fillStyle = '#1d08261a'
    for (let y = 120; y < 1200; y += 240) c.fillRect(0, y, 2048, 1)
    c.strokeStyle = '#ffc1ae6b'
    c.lineWidth = 3
    c.strokeRect(58, 58, 1932, 1084)
    for (let i = 0; i < 2; i++) {
      c.save()
      c.translate(1024, 600)
      c.rotate(i * Math.PI)
      c.fillStyle = '#fff4deaa'
      c.font = '800 50px Arial, sans-serif'
      c.textAlign = 'center'
      c.fillText('R O B O T', 0, -390)
      c.restore()
    }
  })
  const mat = new T.MeshStandardMaterial({ map: floor, roughness: 0.61 })
  const ground = new T.Mesh(new T.PlaneGeometry(11.5, 6.75), mat)
  ground.receiveShadow = true
  scene.add(ground)
  return (eye: T.Vector3) => prepare(stands.worldToLocal(eye.clone()))
}

function paddle() {
  const group = new T.Group()
  const wood = material(0xf0bd73)
  const part = (radius: number, length: number, mat: T.Material) =>
    new T.Mesh(new T.CylinderGeometry(radius, radius, length, 48), mat)
  // The centre plane is the contact frame. +X is the face normal, +Z
  // points along the handle from the robot's palm to the blade.
  for (const i of [-1, 0, 1]) {
    const rubber = i === 0 ? wood : material(i > 0 ? 0xd31126 : 0x111520)
    const disk = part(blade, i === 0 ? 0.008 : 0.002, rubber)
    disk.rotation.z = Math.PI / 2
    disk.position.x = i * 0.005
    group.add(disk)
  }
  const handle = part(0.021, 0.159, wood)
  handle.rotation.x = Math.PI / 2
  handle.position.z = -0.147
  group.add(handle)
  return group
}

export function poseStriker(athlete: MatchAthlete, p: PointPose['players'][number], time: number) {
  // Solve back from the calibrated point inside the closed fingers.
  // Rotating the hand after a free-arm solve displaces the handle.
  const grip = new V(0.099, 0.031, 0).multiplyScalar(1.48).applyQuaternion(p.wrist)
  const position = p.paddle.clone().addScaledVector(p.axis, -0.15).sub(grip)
  const fingers = new V(0.91 * p.dir, -0.415 * p.dir, 0).normalize()
  const inward = new V(0, 0, -1)
  athlete.pose(p, time, {
    right: { position, rotation: p.wrist },
    left: p.presenting
      ? { rotation: frame(fingers, inward, unit(fingers, inward)), weight: p.presenting }
      : undefined,
  })
}

export class Court {
  private scene = new T.Scene()
  private renderer: T.WebGLRenderer
  private lens = new T.PerspectiveCamera(36, 1, 0.02, 60)
  private camera: MatchCamera
  private players: MatchAthlete[]
  private paddles = [paddle(), paddle()]
  private ball = new T.Mesh(
    new T.SphereGeometry(TABLE.ballRadius, 24, 16),
    new T.MeshStandardMaterial({ color: 0xffad22, emissive: 0xad4a02, roughness: 0.82 }),
  )
  private shadow = new T.Mesh(
    new T.CircleGeometry(1, 24),
    new T.MeshBasicMaterial({ color: 0x05162e, transparent: true, depthWrite: false }),
  )
  private trace = new T.BufferGeometry()
  private line = new T.Line(
    this.trace,
    new T.LineBasicMaterial({ vertexColors: true, transparent: true }),
  )
  private samples = new Float32Array(3 * 18)

  private previous?: PointPose['feed']
  private lastTime = -1
  private prepare: (eye: T.Vector3) => void
  private updateShadows: () => void

  constructor(canvas: HTMLCanvasElement, parts: Map<string, T.Group>) {
    const scene = this.scene
    const renderer = (this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    }))
    renderer.toneMapping = T.NeutralToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    scene.background = new T.Color(0x071326)
    scene.environment = arenaLight(renderer)
    scene.environmentIntensity = 0.38
    scene.add(new T.HemisphereLight(0xedf5ff, 0xbba8a6, 0.97))
    const sun = new T.DirectionalLight(0xfffaf3, 2.24)
    sun.position.set(-1.6, -2.8, 6)
    sun.castShadow = true
    sun.shadow.camera.layers.enable(1)
    Object.assign(sun.shadow.camera, { left: -3.8, right: 3.8, top: 3.8, bottom: -3.8, near: 1, far: 12 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.mapSize.set(1536, 1536)
    sun.shadow.normalBias = 0.003
    const fill = new T.DirectionalLight(0xd5dfff, 0.92)
    fill.position.set(2, 3, 4)
    scene.add(sun, sun.target, fill)
    this.prepare = arena(scene)
    table(scene)
    for (const group of parts.values())
      group.traverse((obj) => {
        obj.castShadow = false
      })
    this.players = [new MatchAthlete(parts, 0, 1), new MatchAthlete(parts, 1, 2)]
    for (const player of this.players) scene.add(player.group)
    this.updateShadows = playerShadows(scene, parts, this.players)
    const colors = Array.from({ length: 18 }, (_, i) => [1, 0.88, 0.62, 0.92 * (1 - i / 17)]).flat()
    this.trace.setAttribute(
      'position',
      new T.BufferAttribute(this.samples, 3).setUsage(T.DynamicDrawUsage),
    )
    this.trace.setAttribute('color', new T.Float32BufferAttribute(colors, 4))
    this.line.frustumCulled = false
    scene.add(...this.paddles, this.ball, this.line, this.shadow)
    this.camera = new MatchCamera(this.lens, canvas, () => this.draw(), {
      center: new V(0, 0, 0.79),
      width: 5.1,
      depth: 2.12,
      height: 1.69,
      eye: new V(-0.26, -1, 0.47),
    })
    courtDetail(scene)
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = canvas
      if (!w || !h) return
      renderer.setPixelRatio(Math.min(1.65, devicePixelRatio))
      renderer.setSize(w, h, false)
      this.lens.aspect = w / h
      this.lens.updateProjectionMatrix()
      this.camera.update(this.ball.position, 0)
      this.draw()
    }
    new ResizeObserver(resize).observe(canvas)
    resize()
  }

  private draw() {
    this.prepare(this.lens.position)
    this.renderer.render(this.scene, this.lens)
  }

  render(rally: PointPose, trace: boolean) {
    const { ball, time } = rally
    const dt = this.previous === rally.feed ? time - this.lastTime : 0

    for (const [i, p] of rally.players.entries()) {
      const athlete = this.players[i]
      poseStriker(athlete, p, time)
      const paddle = this.paddles[i]
      paddle.position.copy(p.paddle)
      paddle.quaternion.copy(frame(p.normal, unit(p.axis, p.normal), p.axis))
    }
    this.ball.position.copy(ball)
    const over = Math.abs(ball.x) <= half && Math.abs(ball.y) <= edge
    this.shadow.position.set(ball.x, ball.y, over ? TABLE.height + 0.001 : 0.002)
    this.shadow.scale.setScalar(0.021 + 0.029 * (ball.z - this.shadow.position.z))
    this.shadow.material.opacity = over ? 0.42 : 0.18
    if (this.previous !== rally.feed || dt > 0) {
      // The interpolated head and the latest measured impact can differ
      // by several centimetres at 60 Hz. Keep both in the visible line.
      this.samples.set(rally.trace.subarray(0, -3), 3)
      ball.toArray(this.samples, 0)
      this.trace.attributes.position.needsUpdate = true
      this.trace.setDrawRange(0, rally.samples ? Math.min(rally.samples + 1, this.samples.length / 3) : 0)
    }
    this.line.visible = trace
    this.updateShadows()
    // Leave the follow camera on the players when the dead ball rolls away.
    if (this.previous !== rally.feed || (dt > 0 && !rally.resolved)) this.camera.update(ball, dt)
    this.previous = rally.feed
    this.lastTime = time
    this.draw()
  }
}
