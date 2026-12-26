import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { PairedDefenseWorld } from './world'
type CourtRenderWorld = Pick<PairedDefenseWorld, 'd' | 'spec' | 'bodies' | 'padGroups' | 'ball'> & {
  ballRadius?: number
  volleyball?: boolean
}
import { contact } from '../scene/floor'
import { volleyballTexture } from './volleyball'
/** Full official body meshes bound to both independent sets of live solver poses. */
export class CourtView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(32, 1, 0.02, 30)
  private orbit: OrbitControls
  private links = new Map<number, T.Group>()
  private shadows: { id: number; mesh: ReturnType<typeof contact> }[] = []
  private ball: T.Mesh
  private ballTexture?: T.DataTexture
  private dirty = true
  private resize: ResizeObserver
  private theme: MutationObserver
  constructor(
    private canvas: HTMLCanvasElement,
    w: CourtRenderWorld,
    model: T.Group,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.85
    const pmrem = new T.PMREMGenerator(this.renderer),
      environment = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(environment, 0.04).texture
    this.scene.environmentIntensity = 0.55
    environment.dispose()
    pmrem.dispose()
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(2.45, -3.8, 2.2)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(0, 0, 0.67)
    this.orbit.minDistance = 2.1
    this.orbit.maxDistance = 7
    this.orbit.maxPolarAngle = Math.PI * 0.49
    this.orbit.addEventListener('change', () => (this.dirty = true))
    this.orbit.update()
    this.scene.add(new T.HemisphereLight(0xf3f6fa, 0xb9c4c9, 0.85))
    const light = new T.DirectionalLight(0xfff4e6, 2.8)
    light.position.set(-2, -3, 4)
    light.castShadow = true
    light.shadow.mapSize.set(1024, 1024)
    light.shadow.camera.left = -2.6
    light.shadow.camera.right = 2.6
    light.shadow.camera.top = 2.6
    light.shadow.camera.bottom = -2.6
    light.shadow.normalBias = 0.0015
    this.scene.add(light)
    this.scene.add(new T.DirectionalLight(0xd6e5fa, 0.65))
    const stage = new T.Mesh(
      new T.PlaneGeometry(7, 5),
      new T.MeshStandardMaterial({ color: 0xe2e5e5, roughness: 0.92 }),
    )
    stage.receiveShadow = true
    this.scene.add(stage)
    const court = new T.Mesh(
      new T.PlaneGeometry(4.1, 2.2),
      new T.MeshStandardMaterial({ color: 0xa6c4c4, roughness: 0.91 }),
    )
    court.position.z = 0.001
    court.receiveShadow = true
    this.scene.add(court)
    function line(
      x1: number,
      y1: number,
      z1: number,
      x2: number,
      y2: number,
      z2: number,
      color = 0xeef8f3,
    ) {
      return new T.Line(
        new T.BufferGeometry().setFromPoints([new T.Vector3(x1, y1, z1), new T.Vector3(x2, y2, z2)]),
        new T.LineBasicMaterial({ color }),
      )
    }
    this.scene.add(
      line(-2.05, -1.1, 0.004, 2.05, -1.1, 0.004),
      line(-2.05, 1.1, 0.004, 2.05, 1.1, 0.004),
      line(-2.05, -1.1, 0.004, -2.05, 1.1, 0.004),
      line(2.05, -1.1, 0.004, 2.05, 1.1, 0.004),
      line(0, -1.1, 0.004, 0, 1.1, 0.004),
      line(-0.95, -1.1, 0.004, -0.95, 1.1, 0.004),
      line(0.95, -1.1, 0.004, 0.95, 1.1, 0.004),
    )
    for (const name of ['net_left', 'net_right', 'net_top']) {
      // Model geoms use named physical dimensions from the generated source court.
      const size = name === 'net_top' ? [0.028, 2.2, 0.028] : [0.05, 0.05, 1.04]
      const mesh = new T.Mesh(
        new T.BoxGeometry(...(size as [number, number, number])),
        new T.MeshStandardMaterial({ color: 0x405055, roughness: 0.55, metalness: 0.3 }),
      )
      if (name === 'net_top') mesh.position.set(0, 0, 0.99)
      else mesh.position.set(0, name === 'net_left' ? -1.1 : 1.1, 0.52)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.scene.add(mesh)
    }
    // Render grid; the pass model has a separate ball-only collision surface.
    const netMat = new T.LineBasicMaterial({ color: 0x566a6c, opacity: 0.55, transparent: true })
    const netPoints: number[] = []
    for (let j = 0; j <= 22; j++) {
      const y = -1.1 + j * 0.1
      netPoints.push(0, y, 0.6, 0, y, 0.99)
    }
    for (let j = 0; j <= 4; j++) {
      const z = 0.6 + j * 0.095
      netPoints.push(0, -1.1, z, 0, 1.1, z)
    }
    const netGeo = new T.BufferGeometry()
    netGeo.setAttribute('position', new T.Float32BufferAttribute(netPoints, 3))
    this.scene.add(new T.LineSegments(netGeo, netMat))
    // Use full official source geometry, with only color/material styling for team identity.
    for (const prefix of ['a_', 'b_']) {
      const parts = new Map<string, T.Group>()
      const mats = new Map<string, T.MeshStandardMaterial>()
      let tris = 0
      model.traverse((node) => {
        if (!(node instanceof T.Mesh)) return
        const n = node.name.split('__')[0]
        if (!w.bodies.has(prefix + n)) throw Error('Official G1 visual link mismatch.')
        if (!parts.has(n)) parts.set(n, new T.Group())
        const clone = node.clone()
        tris += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3
        const map = (old: T.Material) => {
          const isJersey = /torso|waist|shoulder_pitch|shoulder_roll/i.test(n) && old.name === 'metal'
          const key = old.name + isJersey
          if (mats.has(key)) return mats.get(key)!
          if (!(old instanceof T.MeshStandardMaterial) || !['metal', 'black'].includes(old.name))
            throw Error('Unexpected G1 source material.')
          const mat = old.clone()
          const color =
            old.name === 'black'
              ? 0x26282a
              : isJersey
                ? prefix === 'a_'
                  ? 0x2787b6
                  : 0xd95d42
                : 0xb6babf
          mat.color.setHex(color)
          mat.metalness = old.name === 'black' ? 0.05 : isJersey ? 0.12 : 0.48
          mat.roughness = isJersey ? 0.65 : 0.43
          mats.set(key, mat)
          return mat
        }
        clone.material = Array.isArray(clone.material) ? clone.material.map(map) : map(clone.material)
        // Dense official meshes retain every triangle; avoid a second full dynamic shadow pass.
        clone.castShadow = clone.receiveShadow = false
        parts.get(n)!.add(clone)
      })
      if (tris !== w.spec.visualTriangles || parts.size !== 30)
        throw Error('Incomplete official G1 visual geometry.')
      for (const [n, g] of parts) {
        this.links.set(w.bodies.get(prefix + n)!, g)
        this.scene.add(g)
      }
    }
    if (this.links.size !== 60) throw Error('Both humanoids must map every physical link.')
    canvas.dataset.mappedBodies = '60'
    canvas.dataset.visualTriangles = String(w.spec.visualTriangles * 2)
    this.ballTexture = w.volleyball ? volleyballTexture() : undefined
    this.ball = new T.Mesh(
      new T.SphereGeometry(w.ballRadius ?? 0.075, 48, 32),
      new T.MeshStandardMaterial({
        color: w.volleyball ? 0xffffff : 0xf2eee5,
        map: this.ballTexture ?? null,
        roughness: 0.72,
      }),
    )
    this.ball.castShadow = this.ball.receiveShadow = true
    this.scene.add(this.ball)
    for (const id of w.padGroups.flatMap((g) => [...g])) {
      const mesh = contact(0.11, 0.085, 0.32)
      mesh.position.z = 0.004
      this.scene.add(mesh)
      this.shadows.push({ id, mesh })
    }
    // Three thin seams move with the actual free body's quaternion.
    for (const axis of w.volleyball ? [] : ['x', 'y', 'z']) {
      const seam = new T.Mesh(
        new T.TorusGeometry(w.ballRadius ?? 0.075, 0.0014, 6, 48),
        new T.MeshStandardMaterial({ color: 0xb5c3c6, roughness: 0.8 }),
      )
      if (axis === 'x') seam.rotateY(Math.PI / 2)
      if (axis === 'y') seam.rotateX(Math.PI / 2)
      this.ball.add(seam)
    }
    this.resize = new ResizeObserver(() => {
      this.resizeCanvas()
      this.dirty = true
    })
    this.resize.observe(canvas)
    this.resizeCanvas()
    this.theme = new MutationObserver(() => {
      this.setTheme()
      this.dirty = true
    })
    this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    this.setTheme()
    this.draw(w, true)
  }
  private resizeCanvas() {
    const w = Math.max(1, this.canvas.clientWidth),
      h = Math.max(1, this.canvas.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }
  private setTheme() {
    this.scene.background = new T.Color(
      document.documentElement.dataset.theme === 'dark' ? 0x252f39 : 0xe9eef0,
    )
  }
  cameraMode(mode: 'court' | 'side' | 'detail') {
    if (mode === 'side') this.camera.position.set(0.03, -4.3, 1.35)
    else if (mode === 'detail') this.camera.position.set(1.0, -2.1, 1.45)
    else this.camera.position.set(2.45, -3.8, 2.2)
    this.orbit.target.set(0, 0, mode === 'detail' ? 0.96 : 0.67)
    this.orbit.update()
    this.dirty = true
  }
  draw(w: CourtRenderWorld, changed = false) {
    if (changed) {
      for (const [i, g] of this.links) {
        g.position.fromArray(w.d.xpos, 3 * i)
        const q = w.d.xquat
        g.quaternion.set(q[4 * i + 1], q[4 * i + 2], q[4 * i + 3], q[4 * i])
      }
      for (const { id, mesh } of this.shadows) {
        const p = w.d.geom_xpos
        mesh.position.set(p[id * 3], p[id * 3 + 1], 0.004)
        mesh.material.uniforms.opacity.value = 0.32 * Math.exp(-Math.max(0, p[id * 3 + 2] - 0.005) * 24)
      }
      this.ball.position.set(...w.ball)
      const q = w.d.qpos
      this.ball.quaternion.set(q[76], q[77], q[78], q[75])
      this.dirty = true
    }
    if (this.dirty) {
      this.renderer.render(this.scene, this.camera)
      this.dirty = false
    }
  }
  dispose() {
    this.resize.disconnect()
    this.theme.disconnect()
    this.orbit.dispose()
    const geos = new Set<T.BufferGeometry>(),
      materials = new Set<T.Material>()
    this.scene.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line) {
        geos.add(o.geometry)
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m)
      }
    })
    geos.forEach((g) => g.dispose())
    materials.forEach((m) => m.dispose())
    this.scene.environment?.dispose()
    this.ballTexture?.dispose()
    this.renderer.dispose()
  }
}
