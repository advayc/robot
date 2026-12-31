import type { floor } from '../../scene/floor'
import type { G1Controller } from './controller'
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export async function loadOfficialVisual(bytes: Uint8Array) {
  return (
    await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(bytes).buffer, '')
  ).scene
}

function createG1Renderer(
  canvas: HTMLCanvasElement,
  scene: T.Scene,
  light: T.DirectionalLight,
  shadowExtent: number,
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, devicePixelRatio))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.NeutralToneMapping
  renderer.toneMappingExposure = 0.9
  const pmrem = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment()
  scene.environment = pmrem.fromScene(room, 0.04).texture
  scene.environmentIntensity = 0.55
  room.dispose()
  pmrem.dispose()
  scene.background = new T.Color(0xe9edf1)
  scene.add(new T.HemisphereLight(0xf4f5f7, 0x9ca3af, 0.75))
  light.position.set(3, -4, 6)
  light.castShadow = true
  light.shadow.mapSize.set(1024, 1024)
  Object.assign(light.shadow.camera, {
    left: -shadowExtent,
    right: shadowExtent,
    top: shadowExtent,
    bottom: -shadowExtent,
    near: 0.1,
    far: 12,
  })
  light.shadow.normalBias = 0.002
  scene.add(light, light.target)
  const fill = new T.DirectionalLight(0xb9d0f4, 0.9)
  fill.position.set(-2, 2, 4)
  scene.add(fill)
  return renderer
}

function createG1Orbit(camera: T.PerspectiveCamera, canvas: HTMLCanvasElement) {
  camera.up.set(0, 0, 1)
  const orbit = new OrbitControls(camera, canvas)
  orbit.enableDamping = true
  orbit.dampingFactor = 0.14
  orbit.minDistance = 1.8
  orbit.maxDistance = 8
  orbit.maxPolarAngle = Math.PI / 2 - 0.04
  return orbit
}

function bindG1Visual(
  canvas: HTMLCanvasElement,
  scene: T.Scene,
  visual: T.Group,
  bodies: ReadonlyMap<string, number>,
) {
  const parts = new Map<string, T.Group>(),
    adjusted = new Set<T.Material>()
  let triangles = 0
  visual.traverse((node) => {
    if (!(node instanceof T.Mesh)) return
    const name = node.name.split('__')[0]
    if (!bodies.has(name)) throw new Error('Unexpected visual link ' + name)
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
  if (triangles !== 393270 || parts.size !== 30) throw new Error('Missing complete official G1 geometry')
  const links = new Map<number, T.Group>()
  for (const [name, part] of parts) {
    links.set(bodies.get(name)!, part)
    scene.add(part)
  }
  canvas.dataset.visualTriangles = String(triangles)
  canvas.dataset.mappedBodies = String(parts.size)
  return links
}

type Stage = {
  height: number
  offset: [number, number, number]
} & ({ floor: ReturnType<typeof floor> } | { anchorX: number; ball: T.Mesh; geom: number })

function orient(object: T.Object3D, quaternions: Float64Array, body: number) {
  const i = 4 * body
  object.quaternion.set(quaternions[i + 1], quaternions[i + 2], quaternions[i + 3], quaternions[i])
}

export abstract class G1View {
  protected readonly renderer: T.WebGLRenderer
  protected readonly scene = new T.Scene()
  protected dirty = true
  private readonly camera: T.PerspectiveCamera
  private readonly orbit: OrbitControls
  private readonly light = new T.DirectionalLight(0xfff5e6, 2.5)
  private readonly anchor = new T.Vector3()
  private readonly delta = new T.Vector3()
  private links!: Map<number, T.Group>
  private stage!: Stage

  protected constructor(
    private readonly canvas: HTMLCanvasElement,
    protected readonly world: G1Controller,
    fov: number,
    shadowExtent: number,
  ) {
    this.camera = new T.PerspectiveCamera(fov, 1, 0.02, 60)
    this.renderer = createG1Renderer(canvas, this.scene, this.light, shadowExtent)
    this.orbit = createG1Orbit(this.camera, canvas)
    this.orbit.addEventListener('change', () => {
      this.dirty = true
    })
  }

  protected stripe(x: number, y: number, w: number, h: number, color = 0xe9eae1) {
    const marker = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color }))
    marker.position.set(x, y, 0.003)
    this.scene.add(marker)
  }

  protected mount(visual: T.Group, stage: Stage) {
    this.stage = stage
    if ('ball' in stage) {
      stage.ball.castShadow = stage.ball.receiveShadow = true
      this.scene.add(stage.ball)
    }
    const theme = () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      this.scene.background = new T.Color(dark ? 0x1c2530 : 0xe9edf1)
      if ('floor' in stage) stage.floor.setDark(dark)
      this.dirty = true
    }
    new MutationObserver(theme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    theme()
    this.links = bindG1Visual(this.canvas, this.scene, visual, this.world.bodies)
    this.resetCamera()
    new ResizeObserver(() => this.resize()).observe(this.canvas)
    this.resize()
  }

  resetCamera() {
    const stage = this.stage
    if ('anchorX' in stage) this.anchor.set(stage.anchorX, 0, 0)
    else {
      const q = this.world.d.qpos
      this.anchor.set(q[0], q[1], 0)
    }
    this.light.position.set(3, -4, 6).add(this.anchor)
    this.light.target.position.copy(this.anchor)
    this.orbit.target.set(0, 0, stage.height).add(this.anchor)
    this.camera.position.set(...stage.offset).add(this.anchor)
    this.dirty = true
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
    const d = this.world.d,
      stage = this.stage
    const { xpos, xquat } = d
    for (const [i, link] of this.links) {
      link.position.fromArray(xpos, 3 * i)
      orient(link, xquat, i)
    }
    if ('ball' in stage) {
      // Court cameras stay fixed so both the free ball and the robot remain visible.
      stage.ball.position.fromArray(d.geom_xpos, 3 * stage.geom)
      orient(stage.ball, xquat, this.world.m.geom_bodyid[stage.geom])
    } else {
      // Locomotion follows the pelvis over the stationary world grid.
      const q = d.qpos
      this.delta.set(q[0], q[1], 0).sub(this.anchor)
      this.camera.position.add(this.delta)
      this.orbit.target.add(this.delta)
      this.light.position.add(this.delta)
      this.light.target.position.add(this.delta)
      this.anchor.set(q[0], q[1], 0)
      stage.floor.uniforms.center.value.set(q[0], q[1])
    }
    this.orbit.update()
    this.renderer.render(this.scene, this.camera)
  }
}
