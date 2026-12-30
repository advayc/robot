import * as T from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { bindG1Visual, createG1Orbit, createG1Renderer, syncG1Pose } from '../learned-g1/visual'
import type { FoamDefenseWorld } from './world'

export class FoamDefenseView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(33, 1, 0.02, 60)
  private orbit: OrbitControls
  private links: Map<number, T.Group>
  private light = new T.DirectionalLight(0xfff5e6, 2.5)
  private anchor = new T.Vector3()
  private dirty = true
  private ball: T.Mesh
  constructor(
    private canvas: HTMLCanvasElement,
    private world: FoamDefenseWorld,
    visual: T.Group,
  ) {
    this.renderer = createG1Renderer(canvas, this.scene, this.light, 4.5)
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
    this.links = bindG1Visual(canvas, this.scene, visual, world.bodies)
    this.orbit = createG1Orbit(this.camera, canvas)
    this.orbit.addEventListener('change', () => {
      this.dirty = true
    })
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
    syncG1Pose(this.links, d)
    // Keep the camera anchored to the court, not the robot. Both lateral
    // displacement and the incoming freely rolling foam ball stay visible.
    this.ball.position.fromArray(d.geom_xpos, this.world.ballGeom * 3)
    const i = this.world.m.geom_bodyid[this.world.ballGeom] * 4
    this.ball.quaternion.set(d.xquat[i + 1], d.xquat[i + 2], d.xquat[i + 3], d.xquat[i])
    this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }
}
