import * as T from 'three'
import { heading } from './controller'
import { G1View } from './visual'
import type { OfficialG1World } from './world'
import { floor } from '../../scene/floor'
import { MARKER_PALETTE, MARKER_RADIUS, SENSOR_HALF_SPAN, SENSOR_SIZE } from './marker-sensor'

export class OfficialG1View extends G1View {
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

  constructor(canvas: HTMLCanvasElement, world: OfficialG1World, visual: T.Group) {
    super(canvas, world, 33, 2.2)
    const grid = floor(1.55, 0.25)
    this.scene.add(grid.group)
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

    // Flat neutral visual cover over the red paint patch. The real marker
    // remains in the scene beneath it; the isolated marker layer's depth
    // test actually hides the RGB pixels. Not an obstacle or physics geom.
    this.redCover.position.set(1.38, 0, 0.015)
    this.redCover.layers.enable(this.markerLayer)
    this.redCover.visible = false
    this.scene.add(this.redCover)
    this.mount(visual, { floor: grid, height: 0.68, offset: [2.55, -2.65, 1.7] })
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
    const yaw = heading(q)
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
}
