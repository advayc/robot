import { bat } from '../baseball/field'
import { courtDetail } from './detail'
import { spot } from '../penalties/physics'
import * as T from 'three'
import { arenaLight } from '../half-court/venue'
import { loadG1Visual, playerLinks, type G1Visual } from '../humanoid/gym'
import { canvasTexture } from '../view'
import { MatchAthlete } from './athlete'
import { MatchCamera } from './camera'
import type { SportGame } from './contract'
import type { Frame } from './playback'
import { playerShadows } from './shadows'
import { buildVenue, matchBall, type FieldSport } from './venue'

const V = T.Vector3
export async function createView(canvas: HTMLCanvasElement, sport: FieldSport, game: SportGame) {
  const [bytes, manifest] = await Promise.all([
    fetch('/embodiments/g1.glb').then((r) => r.arrayBuffer()),
    fetch('/embodiments/g1.json').then((r) => r.json() as Promise<G1Visual>),
  ])
  const parts = playerLinks(await loadG1Visual(new Uint8Array(bytes), manifest), manifest)
  for (const part of parts.values())
    part.traverse((child) => {
      child.castShadow = false
    })
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.toneMapping = T.NeutralToneMapping
  renderer.localClippingEnabled = true
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  scene.background = new T.Color(0x071122)
  scene.fog = new T.Fog(0x101b32, 28, 68)
  scene.environment = arenaLight(renderer)
  scene.environmentIntensity = 0.46
  const camera = new T.PerspectiveCamera(38, 1, 0.045, 140)
  const soccer = sport === 'penalties'
  const diamond = sport === 'baseball'
  const center = soccer ? -7 : diamond ? -9 : 0
  const sun = new T.DirectionalLight(0xfffaf4, 2.18)
  sun.position.set(center - 4.2, -5.7, 13)
  sun.target.position.set(center, 0, 0)
  sun.castShadow = true
  sun.shadow.camera.layers.enable(1)
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.3, far: 30 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.009
  sun.shadow.radius = 2
  sun.shadow.mapSize.set(1536, 1536)
  const fill = new T.DirectionalLight(0xdde8ff, 0.86)
  fill.position.set(3, 4, 6)
  scene.add(sun, sun.target, fill, new T.HemisphereLight(0xe2edff, 0xc4b89e, 0.86))
  const { prepare, goal } = buildVenue(scene, sport, game.court)
  const athletes = game.players.map((p, i) => new MatchAthlete(parts, p.team, i + 1))
  const updateShadows = playerShadows(scene, parts, athletes)
  const ball = matchBall(sport, game.radius)
  const wood = diamond ? bat() : null
  if (wood) scene.add(wood)
  const axis = new V()
  const up = new V(0, 0, 1)
  const shade = canvasTexture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, '#041027e6')
    g.addColorStop(1, '#04102700')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
  const shadows = Array.from(
    { length: athletes.length + 1 },
    () =>
      new T.Mesh(
        new T.PlaneGeometry(),
        new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }),
      ),
  )
  const history: T.Vector3[] = []
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(96 * 3), 3))
  const trail = new T.Line(
    geometry,
    new T.LineBasicMaterial({ color: 0xfff0ba, transparent: true, opacity: 0.78 }),
  )
  trail.frustumCulled = false
  scene.add(...athletes.map((a) => a.group), ...shadows, ball, trail)
  courtDetail(scene)
  function draw() {
    prepare(camera.position)
    renderer.render(scene, camera)
  }
  const controls = new MatchCamera(camera, canvas, draw, {
    center: new V(center, 0, sport === 'volleyball' ? 1.7 : 1.05),
    width: soccer ? 16 : game.court.length + (game.court.netHeight ? 2.7 : 0.3),
    depth: soccer ? 8.4 : game.court.width,
    height: soccer ? 2.9 : sport === 'volleyball' ? 4.6 : 2.6,
    eye: soccer ? new V(-1, -0.47, 0.37) : undefined,
    penaltySpot: soccer ? spot : undefined,
    diamond,
  })
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(1.7, devicePixelRatio))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    controls.update(ball.position, 0)
  }
  resize()
  new ResizeObserver(() => {
    resize()
    draw()
  }).observe(canvas)
  canvas.dataset.players = String(athletes.length)
  canvas.dataset.physicsHz = '120'
  let last = -1
  let phase = ''
  const delta = new V()
  return (frame: Frame, trace: boolean) => {
    const { clock, players } = frame
    const elapsed = last < 0 ? 0 : clock - last
    last = clock
    players.forEach((p, i) => {
      athletes[i].pose(p, clock)
      const shadow = shadows[i]
      shadow.visible = !p.out
      shadow.position.set(p.pos.x, p.pos.y, 0.002)
      shadow.scale.set(1.15, 0.88, 1)
      shadow.material.opacity = 0.36 / (1 + 2 * p.pos.z)
    })
    if (wood) {
      // Match the two grip centres on the same interpolated pose as the
      // batter, including in a paused or half-speed replay.
      const { leftHand, rightHand } = players[1]
      axis.copy(rightHand!).sub(leftHand!).normalize()
      wood.position.copy(leftHand!).addScaledVector(axis, -0.09)
      wood.quaternion.setFromUnitVectors(up, axis)
    }
    updateShadows()
    delta.copy(ball.position)
    ball.position.copy(frame.ball)
    goal?.update(frame.ball, !!frame.netted)
    const { x, y, z } = ball.position
    const ground = shadows[players.length]
    ground.position.set(x, y, 0.003)
    ground.scale.setScalar(0.34 + 0.13 * z)
    ground.material.opacity = 0.94 / (1 + z * 0.72)
    delta.sub(ball.position)
    const shift = delta.length()
    const newServe = frame.phase === 'Service' && phase !== frame.phase
    phase = frame.phase
    const jump = newServe || elapsed < 0 || elapsed > 0.25 || shift > Math.max(1, elapsed * 42)
    if (frame.ballRotation) ball.quaternion.copy(frame.ballRotation)
    if (!trace || jump) history.length = 0
    else if (elapsed > 0) {
      history.push(ball.position.clone())
      if (history.length > 96) history.shift()
    }
    trail.visible = history.length > 1
    if (trail.visible) {
      geometry.setFromPoints(history)
      geometry.setDrawRange(0, history.length)
    }
    if (elapsed !== 0 || !clock) controls.update(ball.position, jump || !clock ? 0 : elapsed)
    draw()
  }
}
