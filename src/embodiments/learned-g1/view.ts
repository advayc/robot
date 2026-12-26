import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { OfficialG1World } from './world'
import { floor } from '../../scene/floor'
import { MARKER_PALETTE, MARKER_RADIUS, SENSOR_HALF_SPAN, SENSOR_SIZE } from './marker-sensor'

export async function loadOfficialVisual(bytes: Uint8Array) {
  return (
    await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(bytes).buffer, '')
  ).scene
}
export class OfficialG1View {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(33, 1, 0.02, 60)
  private orbit: OrbitControls
  private links = new Map<number, T.Group>()
  private light = new T.DirectionalLight(0xfff5e6, 2.5)
  private anchor = new T.Vector3()
  private dirty = true
  // Isolated top-down marker exposure from the same visible marker meshes.
  // They are intentionally virtual paint: no physical geoms or collisions.
  private markerCamera = new T.OrthographicCamera(
    -SENSOR_HALF_SPAN,
    SENSOR_HALF_SPAN,
    SENSOR_HALF_SPAN,
    -SENSOR_HALF_SPAN,
    0.01,
    20,
  )
  private markerTarget = new T.WebGLRenderTarget(SENSOR_SIZE, SENSOR_SIZE, {
    depthBuffer: true,
    stencilBuffer: false,
  })
  private markerPixels = new Uint8Array(SENSOR_SIZE * SENSOR_SIZE * 4)
  private readonly markerLayer = 3
  private readonly sensorBackground = new T.Color(0x000000)
  private readonly markerPaint = new Map<
    keyof typeof MARKER_PALETTE,
    T.Mesh<T.CircleGeometry, T.MeshBasicMaterial>
  >()
  private readonly decoyPaint = new T.Mesh(
    new T.PlaneGeometry(0.24, 0.24),
    new T.MeshBasicMaterial({ color: 0xd92d3d, toneMapped: false }),
  )
  private redCover = new T.Mesh(
    new T.PlaneGeometry(0.37, 0.37),
    new T.MeshBasicMaterial({ color: 0x939da6, toneMapped: false }),
  )

  private floor: ReturnType<typeof floor>
  constructor(
    private canvas: HTMLCanvasElement,
    private world: OfficialG1World,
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
      left: -2.2,
      right: 2.2,
      top: 2.2,
      bottom: -2.2,
      near: 0.1,
      far: 12,
    })
    this.light.shadow.normalBias = 0.002
    this.scene.add(this.light, this.light.target)
    const fill = new T.DirectionalLight(0xb9d0f4, 0.9)
    fill.position.set(-2, 2, 4)
    this.scene.add(fill)
    this.floor = floor(1.55, 0.25)
    this.scene.add(this.floor.group)
    this.markerTarget.texture.colorSpace = T.SRGBColorSpace
    this.markerCamera.layers.set(this.markerLayer)
    const patches = [
      { color: 'red', x: 1.38, y: 0 },
      { color: 'green', x: 0.05, y: 1.26 },
      { color: 'blue', x: 0.45, y: -1.3 },
    ] as const
    for (const patch of patches) {
      const mesh = new T.Mesh(
        new T.CircleGeometry(MARKER_RADIUS, 48),
        new T.MeshBasicMaterial({
          color: MARKER_PALETTE[patch.color],
          toneMapped: false,
        }),
      )
      mesh.position.set(patch.x, patch.y, 0.004)
      mesh.layers.enable(this.markerLayer)
      // The sensing/planning layer is given pixels only, not this layout.
      this.markerPaint.set(patch.color, mesh)
      this.scene.add(mesh)
    }
    // Square paint distractor is visually distinct from a target circle,
    // rendered through the same actual sensor. No collision geometry.
    this.decoyPaint.position.set(-0.85, -0.65, 0.007)
    this.decoyPaint.rotation.z = 0.42
    this.decoyPaint.layers.enable(this.markerLayer)
    this.decoyPaint.visible = false
    this.scene.add(this.decoyPaint)

    const theme = () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      this.scene.background = new T.Color(dark ? 0x1c2530 : 0xe9edf1)
      this.floor.setDark(dark)
      this.dirty = true
    }
    new MutationObserver(theme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    theme()
    // Flat neutral visual cover over the red paint patch. The real marker
    // remains in the scene beneath it; the isolated marker layer's depth
    // test actually hides the RGB pixels. Not an obstacle or physics geom.
    this.redCover.position.set(1.38, 0, 0.015)
    this.redCover.layers.enable(this.markerLayer)
    this.redCover.visible = false
    this.scene.add(this.redCover)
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
  setMarkerChallenge(challenge: 'plain' | 'dim' | 'clutter') {
    const dim = { red: 0x59242a, green: 0x215a35, blue: 0x263c85 }
    for (const [color, mesh] of this.markerPaint)
      mesh.material.color.setHex(challenge === 'plain' ? MARKER_PALETTE[color] : dim[color])
    this.decoyPaint.visible = challenge === 'clutter'
    this.dirty = true
  }
  setRedOccluded(covered: boolean) {
    this.redCover.visible = covered
    this.dirty = true
  }
  /** Read a fresh actual bottom-up RGBA render centered on the simulated
   * pelvis heading. The isolated paint-marker camera intentionally excludes
   * body geometry and the visual floor; it is not a real head-camera or
   * general obstacle detector. No target coordinates leave the renderer. */
  observeMarkers() {
    const q = this.world.d.qpos as Float64Array
    const yaw = Math.atan2(2 * (q[3] * q[6] + q[4] * q[5]), 1 - 2 * (q[5] * q[5] + q[6] * q[6]))
    this.markerCamera.position.set(q[0], q[1], 8)
    this.markerCamera.up.set(Math.cos(yaw), Math.sin(yaw), 0)
    this.markerCamera.lookAt(q[0], q[1], 0)
    this.markerCamera.updateMatrixWorld(true)
    const prev = this.renderer.getRenderTarget(),
      previousBackground = this.scene.background
    try {
      this.scene.background = this.sensorBackground
      this.renderer.setRenderTarget(this.markerTarget)
      this.renderer.clear()
      this.renderer.render(this.scene, this.markerCamera)
      this.renderer.readRenderTargetPixels(
        this.markerTarget,
        0,
        0,
        SENSOR_SIZE,
        SENSOR_SIZE,
        this.markerPixels,
      )
      return this.markerPixels.slice()
    } finally {
      this.renderer.setRenderTarget(prev)
      this.scene.background = previousBackground
      this.dirty = true
    }
  }
  resetCamera() {
    this.anchor.set(this.world.d.qpos[0], this.world.d.qpos[1], 0)
    this.light.position.copy(this.anchor).add(new T.Vector3(3, -4, 6))
    this.light.target.position.copy(this.anchor)
    this.dirty = true
    this.orbit.target.copy(this.anchor).add(new T.Vector3(0, 0, 0.68))
    this.camera.position.copy(this.anchor).add(new T.Vector3(2.55, -2.65, 1.7))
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
    // Follow the actual free-base position. World grid stays static so root
    // translation remains visible; camera motion never writes solver state.
    const next = new T.Vector3(d.qpos[0], d.qpos[1], 0),
      delta = next.clone().sub(this.anchor)
    this.camera.position.add(delta)
    this.orbit.target.add(delta)
    this.light.position.add(delta)
    this.light.target.position.add(delta)
    this.anchor.copy(next)
    this.floor.uniforms.center.value.set(next.x, next.y)
    this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }
}
