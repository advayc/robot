import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { FlexWorld } from './world'
export class FlexView {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(39, 1, 0.03, 15)
  private orbit: OrbitControls
  private cloth: T.Mesh
  private meshGeo = new T.BufferGeometry()
  private wireGeo = new T.BufferGeometry()
  private positions = new T.BufferAttribute(new Float32Array(243), 3)
  private sphere: T.Mesh
  private dirty = true
  private resize: ResizeObserver
  private theme: MutationObserver
  constructor(canvas: HTMLCanvasElement, world: FlexWorld) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    const pmrem = new T.PMREMGenerator(this.renderer),
      room = new RoomEnvironment()
    const env = pmrem.fromScene(room, 0.04)
    this.scene.environment = env.texture
    room.dispose()
    pmrem.dispose()
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(1.65, -2.15, 1.7)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(0, 0, 0.6)
    this.orbit.minDistance = 1.3
    this.orbit.maxDistance = 4
    this.orbit.maxPolarAngle = Math.PI * 0.48
    this.orbit.addEventListener('change', () => (this.dirty = true))
    this.orbit.update()
    this.scene.add(new T.HemisphereLight(0xf8fbff, 0x858a8d, 2.25))
    const sun = new T.DirectionalLight(0xfff3e6, 3.1)
    sun.position.set(-2, -3, 5)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.left = -2
    sun.shadow.camera.right = 2
    sun.shadow.camera.top = 2
    sun.shadow.camera.bottom = -2
    sun.shadow.bias = -0.0001
    this.scene.add(sun)
    const floor = new T.Mesh(
      new T.PlaneGeometry(6, 6),
      new T.MeshStandardMaterial({ color: 0xdde1e3, roughness: 0.91 }),
    )
    floor.receiveShadow = true
    this.scene.add(floor)
    const floorGrid = new T.GridHelper(5, 50, 0xb4bdc2, 0xc8d0d4)
    floorGrid.rotation.x = Math.PI / 2
    floorGrid.position.z = 0.001
    this.scene.add(floorGrid)
    const frameMat = new T.MeshStandardMaterial({ color: 0x344047, metalness: 0.45, roughness: 0.35 })
    const m = world.m
    for (let i = 0; i < m.ngeom; i++) {
      if (m.geom_type[i] !== 6) continue
      const [x, y, z] = Array.from(m.geom_size.subarray(i * 3, i * 3 + 3)) as number[]
      const mesh = new T.Mesh(new T.BoxGeometry(x * 2, y * 2, z * 2), frameMat)
      mesh.position.set(m.geom_pos[i * 3], m.geom_pos[i * 3 + 1], m.geom_pos[i * 3 + 2])
      mesh.castShadow = mesh.receiveShadow = true
      this.scene.add(mesh)
    }
    this.meshGeo.setAttribute('position', this.positions)
    this.meshGeo.setIndex(Array.from(world.triangles))
    this.cloth = new T.Mesh(
      this.meshGeo,
      new T.MeshStandardMaterial({
        color: 0x298b8a,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        side: T.DoubleSide,
        roughness: 0.88,
        metalness: 0,
        transparent: false,
      }),
    )
    this.cloth.castShadow = this.cloth.receiveShadow = true
    this.cloth.frustumCulled = false
    this.scene.add(this.cloth)
    const edges = new Set<string>()
    const indices: number[] = []
    for (let i = 0; i < world.triangles.length; i += 3) {
      for (const [a, b] of [
        [world.triangles[i], world.triangles[i + 1]],
        [world.triangles[i + 1], world.triangles[i + 2]],
        [world.triangles[i + 2], world.triangles[i]],
      ]) {
        const key = [Math.min(a, b), Math.max(a, b)].join(':')
        if (!edges.has(key)) {
          edges.add(key)
          indices.push(a, b)
        }
      }
    }
    this.wireGeo.setAttribute('position', this.positions)
    this.wireGeo.setIndex(indices)
    const wire = new T.LineSegments(
      this.wireGeo,
      new T.LineBasicMaterial({ color: 0x154b4d, transparent: true, opacity: 0.7, depthTest: true }),
    )
    wire.frustumCulled = false
    this.scene.add(wire)
    this.sphere = new T.Mesh(
      new T.SphereGeometry(0.1, 48, 32),
      new T.MeshStandardMaterial({ color: 0xd94e24, roughness: 0.42, metalness: 0.06 }),
    )
    this.sphere.castShadow = this.sphere.receiveShadow = true
    this.scene.add(this.sphere)
    const anchorGeo = new T.SphereGeometry(0.013, 14, 10),
      anchorMat = new T.MeshStandardMaterial({ color: 0x9fb7bc, metalness: 0.65, roughness: 0.3 })
    for (let i = 0; i < 81; i++)
      if (world.m.flex_vertbodyid[i] === 0) {
        const anchor = new T.Mesh(anchorGeo, anchorMat)
        anchor.position.fromArray(world.rest, i * 3)
        this.scene.add(anchor)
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
    this.draw(world, true)
  }
  private setTheme() {
    this.scene.background = new T.Color(
      document.documentElement.dataset.theme === 'dark' ? 0x252f36 : 0xe5eaed,
    )
  }
  private resizeCanvas() {
    const c = this.renderer.domElement
    const w = Math.max(1, c.clientWidth),
      h = Math.max(1, c.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }
  selectCamera(mode: 'perspective' | 'side' | 'top') {
    if (mode === 'side') this.camera.position.set(2.7, 0, 0.65)
    else if (mode === 'top') this.camera.position.set(0.001, 0, 3.05)
    else this.camera.position.set(1.65, -2.15, 1.7)
    this.orbit.target.set(0, 0, 0.6)
    this.orbit.update()
    this.dirty = true
  }
  draw(world: FlexWorld, changed = false) {
    if (changed) {
      this.positions.array.set(world.vertices)
      this.positions.needsUpdate = true
      this.meshGeo.computeVertexNormals()
      this.sphere.position.set(...world.ball)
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
    this.scene.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Line) {
        o.geometry.dispose()
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose()
      }
    })
    this.scene.environment?.dispose()
    this.renderer.dispose()
  }
}
