import type { MjData } from '@mujoco/mujoco'
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export function createG1Renderer(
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

export function createG1Orbit(camera: T.PerspectiveCamera, canvas: HTMLCanvasElement) {
  camera.up.set(0, 0, 1)
  const orbit = new OrbitControls(camera, canvas)
  orbit.enableDamping = true
  orbit.dampingFactor = 0.14
  orbit.minDistance = 1.8
  orbit.maxDistance = 8
  orbit.maxPolarAngle = Math.PI / 2 - 0.04
  return orbit
}

export function bindG1Visual(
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

export function syncG1Pose(links: ReadonlyMap<number, T.Group>, d: MjData) {
  for (const [i, link] of links) {
    link.position.fromArray(d.xpos, 3 * i)
    link.quaternion.set(d.xquat[i * 4 + 1], d.xquat[i * 4 + 2], d.xquat[i * 4 + 3], d.xquat[i * 4])
  }
}
