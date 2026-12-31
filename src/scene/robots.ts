import * as T from 'three'
import { cubeColors } from '../model/types'
import type { World } from '../sim/physics'
import { buildKit } from './kits'

type Prefab = 'spot' | 'panda'
const sources = new Map<Prefab, T.Group>()
async function loadPrefab(file: Prefab) {
  // The maker kits are built procedurally. Defer the mesh loader until
  // a Menagerie robot is selected.
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ])
  const gltf = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(import.meta.env.BASE_URL + 'robots/' + file + '.glb')
  return gltf.scene
}

function finish(source: T.MeshStandardMaterial) {
  const material = source.clone()
  // The GLBs share a default finish across painted housings, joints and tools.
  switch (material.name) {
    case 'wrap':
      material.color.setHex(0xffbd13)
      material.roughness = 0.31
      material.metalness = 0.12
      break
    case 'BlackAbs':
    case 'black':
      material.color.setHex(0x222935)
      material.roughness = 0.44
      material.metalness = 0.22
      break
    case 'white':
      material.color.setHex(0xebedf0)
      material.roughness = 0.29
      break
    case 'off_white':
      material.color.setHex(0xbfc8d1)
      material.metalness = 0.56
      material.roughness = 0.36
      break
    case 'light_blue':
      material.color.setHex(0x185acc)
      break
  }
  return material
}

export async function links(w: World) {
  if (w.kind === 'biped' || w.kind === 'quad') return buildKit(w)
  const file = w.kind === 'spot' ? 'spot' : 'panda'
  const prefab = sources.get(file) ?? (await loadPrefab(file))
  // The world and the separately drawn cubes have no mesh in the GLB.
  const bodies = new Set(w.bodies.slice(1))
  if (w.kind === 'arms') for (const color of cubeColors) bodies.delete(color)
  const parts = new Map<string, T.Group>()
  for (const prefix of w.kind === 'spot' ? [''] : ['left_', 'right_']) {
    prefab.traverse((node) => {
      if (!(node instanceof T.Mesh)) return
      const name = prefix + node.name.split('__')[0]
      if (!bodies.has(name)) throw new Error('Missing rigid body for ' + name)
      if (!parts.has(name)) parts.set(name, new T.Group())
      const mesh = node.clone()
      mesh.material = finish(node.material)
      mesh.castShadow = mesh.receiveShadow = true
      parts.get(name)!.add(mesh)
    })
  }
  if (parts.size !== bodies.size) throw new Error('Incomplete model in ' + file + '.glb')
  sources.set(file, prefab)
  return parts
}

export function dispose(object: T.Object3D, keepGeometry = false) {
  const materials = new Set<T.Material>()
  object.traverse((child) => {
    if (child instanceof T.Mesh || child instanceof T.Line) {
      if (!keepGeometry) child.geometry.dispose()
      if (child instanceof T.InstancedMesh) child.dispose()
      if (Array.isArray(child.material)) child.material.forEach((m) => materials.add(m))
      else materials.add(child.material)
    }
  })
  materials.forEach((material) => material.dispose())
}
