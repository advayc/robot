import * as T from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { bindG1Visual, createG1Orbit, createG1Renderer, syncG1Pose } from '../learned-g1/visual'
import type { SoccerWorld } from './world'

export class SoccerView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(38, 1, 0.02, 60)
  private orbit: OrbitControls
  private links: Map<number, T.Group>
  private light = new T.DirectionalLight(0xfff5e6, 2.5)
  private anchor = new T.Vector3()
  private dirty = true
  private ball: T.Mesh
  constructor(
    private canvas: HTMLCanvasElement,
    private world: SoccerWorld,
    visual: T.Group,
  ) {
    this.renderer = createG1Renderer(canvas, this.scene, this.light, 4.5)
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
    syncG1Pose(this.links, d)
    this.ball.position.fromArray(d.geom_xpos, this.world.ballGeom * 3)
    const i = this.world.m.geom_bodyid[this.world.ballGeom] * 4
    this.ball.quaternion.set(d.xquat[i + 1], d.xquat[i + 2], d.xquat[i + 3], d.xquat[i])
    this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }
}
