import * as T from 'three'
import type { World } from '../sim/physics'
import { buildKit } from './kits'

const sources = new Map<string, Promise<T.Group>>()
async function loadPrefab(file: string) {
  if (!sources.has(file)) {
    // The maker kits are built procedurally. Defer the mesh loader until
    // a Menagerie robot is selected.
    const group = Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
    ])
      .then(([{ GLTFLoader }, { MeshoptDecoder }]) =>
        new GLTFLoader()
          .setMeshoptDecoder(MeshoptDecoder)
          .loadAsync(import.meta.env.BASE_URL + 'robots/' + file + '.glb'),
      )
      .then((gltf) => gltf.scene)
      .catch((err) => {
        sources.delete(file)
        throw err
      })
    sources.set(file, group)
  }
  return sources.get(file)!
}

export async function links(w: World) {
  if (w.kind === 'biped' || w.kind === 'quad') return buildKit(w)
  const prefab = await loadPrefab(w.kind === 'spot' ? 'spot' : 'panda')
  const parts = new Map<string, T.Group>()
  for (const prefix of w.kind === 'spot' ? [''] : ['left_', 'right_']) {
    prefab.traverse((node) => {
      if (!(node instanceof T.Mesh)) return
      const name = prefix + node.name.split('__')[0]
      if (!w.bodies.includes(name)) throw new Error('Missing rigid body for ' + name)
      if (!parts.has(name)) parts.set(name, new T.Group())
      const mesh = node.clone()
      mesh.material = node.material.clone()
      mesh.castShadow = mesh.receiveShadow = true
      parts.get(name)!.add(mesh)
    })
  }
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
