import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { SoccerWorld } from './world'

export class SoccerView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(38, 1, 0.02, 60)
  private orbit: OrbitControls
  private links = new Map<number, T.Group>()
  private light = new T.DirectionalLight(0xfff5e6, 2.5)
  private anchor = new T.Vector3()
  private dirty = true
  private ball: T.Mesh
  constructor(
    private canvas: HTMLCanvasElement,
    private world: SoccerWorld,
    visual: T.Group,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.9
    const pmrem = new T.PMREMGenerator(this.renderer),
      room = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(room, 0.04).texture
    this.scene.environmentIntensity = 0.55
    room.dispose()
    pmrem.dispose()
    this.scene.background = new T.Color(0xe9edf1)
    this.scene.add(new T.HemisphereLight(0xf4f5f7, 0x9ca3af, 0.75))
    this.light.position.set(3, -4, 6)
    this.light.castShadow = true
    this.light.shadow.mapSize.set(1024, 1024)
    Object.assign(this.light.shadow.camera, {
      left: -4.5,
      right: 4.5,
      top: 4.5,
      bottom: -4.5,
      near: 0.1,
      far: 12,
    })
    this.light.shadow.normalBias = 0.002
    this.scene.add(this.light, this.light.target)
    const fill = new T.DirectionalLight(0xb9d0f4, 0.9)
    fill.position.set(-2, 2, 4)
    this.scene.add(fill)
    // Visual-only football training pitch exactly on the solver ground plane.
    // Marked strips and the nominal short-pass line never collide with the ball.
    const turf = new T.Mesh(
      new T.PlaneGeometry(24, 14),
      new T.MeshStandardMaterial({ color: 0x46794c, roughness: 0.9 }),
    )
    turf.receiveShadow = true
    this.scene.add(turf)
    for (let i = -12; i < 12; i++) {
      if (i % 2 === 0) continue
      const mow = new T.Mesh(
        new T.PlaneGeometry(1, 14),
        new T.MeshStandardMaterial({ color: 0x4b8051, roughness: 0.94 }),
      )
      mow.position.set(i + 0.5, 0, 0.001)
      mow.receiveShadow = true
      this.scene.add(mow)
    }
    const line = (x: number, y: number, w: number, h: number, color = 0xe9eae1) => {
      const marker = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color }))
      marker.position.set(x, y, 0.003)
      this.scene.add(marker)
    }
    line(0.9, -0.65, 3.6, 0.025)
    line(0.9, 0.65, 3.6, 0.025)
    line(-0.9, 0, 0.025, 1.3)
    line(2.7, 0, 0.025, 1.3)
    line(0.71, 0, 0.018, 1.3, 0xf4e8b1)
    // A football has its own presentation, not basketball seams or foam.
    // The actual solver quaternion rotates the marked spherical surface.
    const surface = document.createElement('canvas')
    surface.width = 512
    surface.height = 256
    const ctx = surface.getContext('2d')!
    ctx.fillStyle = '#e8e9e5'
    ctx.fillRect(0, 0, 512, 256)
    ctx.fillStyle = '#23262a'
    const pentagon = (x: number, y: number, r: number, rot: number) => {
      ctx.beginPath()
      for (let i = 0; i < 5; i++) {
        const a = rot + (i * 2 * Math.PI) / 5
        const u = x + r * Math.cos(a),
          v = y + r * Math.sin(a)
        if (i === 0) ctx.moveTo(u, v)
        else ctx.lineTo(u, v)
      }
      ctx.closePath()
      ctx.fill()
    }
    for (let row = 0; row < 3; row++)
      for (let k = -1; k < 5; k++)
        pentagon(k * 128 + (row % 2) * 64, 43 + row * 85, 23, (row * Math.PI) / 5)
    const texture = new T.CanvasTexture(surface)
    texture.colorSpace = T.SRGBColorSpace
    this.ball = new T.Mesh(
      new T.SphereGeometry(0.11, 48, 28),
      new T.MeshStandardMaterial({ map: texture, roughness: 0.64, metalness: 0 }),
    )
    this.ball.castShadow = this.ball.receiveShadow = true
    this.scene.add(this.ball)
    const theme = () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      this.scene.background = new T.Color(dark ? 0x1c2530 : 0xe9edf1)
      this.dirty = true
    }
    new MutationObserver(theme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    theme()
    const parts = new Map<string, T.Group>(),
      adjusted = new Set<T.Material>()
    let triangles = 0
    visual.traverse((node) => {
      if (!(node instanceof T.Mesh)) return
      const name = node.name.split('__')[0]
      if (!world.bodies.has(name)) throw new Error('Unexpected visual link ' + name)
      if (!parts.has(name)) parts.set(name, new T.Group())
      const mesh = node.clone()
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3
      for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (adjusted.has(mat)) continue
        if (!(mat instanceof T.MeshStandardMaterial) || !['metal', 'black'].includes(mat.name))
          throw new Error('Incompatible official G1 visual material')
        mat.color.setHex(mat.name === 'metal' ? 0xb6babf : 0x26282a)
        mat.metalness = mat.name === 'metal' ? 0.55 : 0.04
        mat.roughness = mat.name === 'metal' ? 0.39 : 0.6
        adjusted.add(mat)
      }
      mesh.castShadow = mesh.receiveShadow = true
      parts.get(name)!.add(mesh)
    })
    if (triangles !== 393270 || parts.size !== 30)
      throw new Error('Missing complete official G1 geometry')
    for (const [name, part] of parts) {
      this.links.set(world.bodies.get(name)!, part)
      this.scene.add(part)
    }
    canvas.dataset.visualTriangles = String(triangles)
    canvas.dataset.mappedBodies = String(parts.size)
    this.camera.up.set(0, 0, 1)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true
    this.orbit.addEventListener('change', () => {
      this.dirty = true
    })
    this.orbit.dampingFactor = 0.14
    this.orbit.minDistance = 1.8
    this.orbit.maxDistance = 8
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.04
    this.resetCamera()
    new ResizeObserver(() => this.resize()).observe(canvas)
    this.resize()
  }
  resetCamera() {
    this.anchor.set(0.65, 0, 0)
    this.light.position.copy(this.anchor).add(new T.Vector3(3, -4, 6))
    this.light.target.position.copy(this.anchor)
    this.dirty = true
    this.orbit.target.copy(this.anchor).add(new T.Vector3(0, 0, 0.62))
    this.camera.position.copy(this.anchor).add(new T.Vector3(2.4, -3.5, 1.95))
    this.orbit.update()
  }
  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!w || !h) return
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
    this.draw()
  }
  draw(force = true) {
    const moved = this.orbit.update()
    if (!force && !this.dirty && !moved) return
    this.dirty = false
    const d = this.world.d
    for (const [i, link] of this.links) {
      link.position.fromArray(d.xpos, 3 * i)
      link.quaternion.set(d.xquat[i * 4 + 1], d.xquat[i * 4 + 2], d.xquat[i * 4 + 3], d.xquat[i * 4])
    }
    // Keep the camera anchored to the court, not the robot. Both lateral
    // displacement and the incoming freely rolling foam ball stay visible.
    this.ball.position.fromArray(d.geom_xpos, this.world.ballGeom * 3)
    const i = this.world.m.geom_bodyid[this.world.ballGeom] * 4
    this.ball.quaternion.set(d.xquat[i + 1], d.xquat[i + 2], d.xquat[i + 3], d.xquat[i])
    this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }
}
