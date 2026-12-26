import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { FoamDefenseWorld } from './world'

export class FoamDefenseView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(33, 1, 0.02, 60)
  private orbit: OrbitControls
  private links = new Map<number, T.Group>()
  private light = new T.DirectionalLight(0xfff5e6, 2.5)
  private anchor = new T.Vector3()
  private dirty = true
  private ball: T.Mesh
  constructor(
    private canvas: HTMLCanvasElement,
    private world: FoamDefenseWorld,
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
    // Flat visual court surface, exactly at the physics plane. Court markings
    // are graphics only; the ball and all limbs use solver transforms.
    const court = new T.Mesh(
      new T.PlaneGeometry(24, 14),
      new T.MeshStandardMaterial({ color: 0xc6a980, roughness: 0.79 }),
    )
    court.receiveShadow = true
    this.scene.add(court)
    const seams = new T.LineSegments(
      new T.BufferGeometry().setFromPoints(
        Array.from({ length: 37 }, (_, i) => [
          new T.Vector3(-12, -7 + i * 0.4, 0.001),
          new T.Vector3(12, -7 + i * 0.4, 0.001),
        ]).flat(),
      ),
      new T.LineBasicMaterial({ color: 0xb1926c, transparent: true, opacity: 0.4 }),
    )
    this.scene.add(seams)
    const stripe = (x: number, y: number, w: number, h: number, color: number) => {
      const marker = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color }))
      marker.position.set(x, y, 0.003)
      this.scene.add(marker)
    }
    stripe(-0.55, -0.23, 5.5, 0.018, 0xf5ead9)
    stripe(-0.55, 0.23, 5.5, 0.018, 0xf5ead9)
    stripe(-0.55, -2.1, 6.6, 0.035, 0xffffff)
    stripe(-0.55, 2.1, 6.6, 0.035, 0xffffff)
    stripe(-3.85, 0, 0.035, 4.2, 0xffffff)
    stripe(2.75, 0, 0.035, 4.2, 0xffffff)
    // Neutral indoor practice hall beyond the court. It is presentation-only,
    // deliberately outside the finite ball lane and actual physics workspace.
    const wall = new T.Mesh(
      new T.PlaneGeometry(24, 4.2),
      new T.MeshStandardMaterial({ color: 0xd8dde1, roughness: 0.92, side: T.DoubleSide }),
    )
    wall.rotation.x = Math.PI / 2
    wall.position.set(0, 6.7, 2.1)
    this.scene.add(wall)
    const lowerWall = new T.Mesh(
      new T.PlaneGeometry(24, 0.95),
      new T.MeshStandardMaterial({ color: 0xa7b4bf, roughness: 0.85 }),
    )
    lowerWall.rotation.x = Math.PI / 2
    lowerWall.position.set(0, 6.69, 0.475)
    this.scene.add(lowerWall)
    for (let i = -4; i <= 4; i++) {
      const panel = new T.Mesh(
        new T.PlaneGeometry(1.65, 1.25),
        new T.MeshBasicMaterial({ color: 0xe8f0f3 }),
      )
      panel.rotation.x = Math.PI / 2
      panel.position.set(i * 2.5, 6.68, 3.1)
      this.scene.add(panel)
    }
    // Sport-specific matte 7-inch foam ball, with a modest practice marking
    // so its actual free-body spin is visible, no basketball texture/seams.
    const surface = document.createElement('canvas')
    surface.width = 256
    surface.height = 128
    const ctx = surface.getContext('2d')!
    ctx.fillStyle = '#ed692b'
    ctx.fillRect(0, 0, 256, 128)
    ctx.fillStyle = '#cc5025'
    ctx.beginPath()
    ctx.ellipse(64, 62, 10, 7, 0, 0, 2 * Math.PI)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(192, 62, 10, 7, 0, 0, 2 * Math.PI)
    ctx.fill()
    const texture = new T.CanvasTexture(surface)
    texture.colorSpace = T.SRGBColorSpace
    this.ball = new T.Mesh(
      new T.SphereGeometry(0.0889, 40, 24),
      new T.MeshStandardMaterial({ map: texture, roughness: 0.88, metalness: 0 }),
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
    this.anchor.set(-0.6, 0, 0)
    this.light.position.copy(this.anchor).add(new T.Vector3(3, -4, 6))
    this.light.target.position.copy(this.anchor)
    this.dirty = true
    this.orbit.target.copy(this.anchor).add(new T.Vector3(0, 0, 0.53))
    this.camera.position.copy(this.anchor).add(new T.Vector3(2.65, -5.9, 3.6))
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
