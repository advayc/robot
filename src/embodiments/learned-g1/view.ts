import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { OfficialG1World } from './world'
import { floor } from '../../scene/floor'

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
