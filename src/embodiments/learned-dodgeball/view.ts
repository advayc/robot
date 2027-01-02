import * as T from 'three'
import { G1View } from '../learned-g1/visual'
import type { FoamDefenseWorld } from './world'

export class FoamDefenseView extends G1View {
  constructor(canvas: HTMLCanvasElement, world: FoamDefenseWorld, visual: T.Group) {
    super(canvas, world, 33, 4.5)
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
    this.stripe(-0.55, -0.23, 5.5, 0.018, 0xf5ead9)
    this.stripe(-0.55, 0.23, 5.5, 0.018, 0xf5ead9)
    this.stripe(-0.55, -2.1, 6.6, 0.035, 0xffffff)
    this.stripe(-0.55, 2.1, 6.6, 0.035, 0xffffff)
    this.stripe(-3.85, 0, 0.035, 4.2, 0xffffff)
    this.stripe(2.75, 0, 0.035, 4.2, 0xffffff)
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
    const ball = new T.Mesh(
      new T.SphereGeometry(0.0889, 40, 24),
      new T.MeshStandardMaterial({ map: texture, roughness: 0.88, metalness: 0 }),
    )
    this.mount(visual, {
      ball,
      geom: world.ballGeom,
      anchorX: -0.6,
      height: 0.53,
      offset: [2.65, -5.9, 3.6],
    })
  }
}
