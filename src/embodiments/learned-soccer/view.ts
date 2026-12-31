import * as T from 'three'
import { G1View } from '../learned-g1/visual'
import type { SoccerWorld } from './world'

export class SoccerView extends G1View {
  constructor(canvas: HTMLCanvasElement, world: SoccerWorld, visual: T.Group) {
    super(canvas, world, 38, 4.5)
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
    this.stripe(0.9, -0.65, 3.6, 0.025)
    this.stripe(0.9, 0.65, 3.6, 0.025)
    this.stripe(-0.9, 0, 0.025, 1.3)
    this.stripe(2.7, 0, 0.025, 1.3)
    this.stripe(0.71, 0, 0.018, 1.3, 0xf4e8b1)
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
    const ball = new T.Mesh(
      new T.SphereGeometry(0.11, 48, 28),
      new T.MeshStandardMaterial({ map: texture, roughness: 0.64, metalness: 0 }),
    )
    this.mount(visual, {
      ball,
      geom: world.ballGeom,
      anchorX: 0.65,
      height: 0.62,
      offset: [2.4, -3.5, 1.95],
    })
  }
}
