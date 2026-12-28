import { BufferAttribute, BufferGeometry, Mesh, Scene, Vector3 } from 'three'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

type Indices = Record<string, [number, string]>

function reduce(full: BufferGeometry, [count, encoded]: [number, string]) {
  const indices = new Uint32Array(count)
  MeshoptDecoder.decodeIndexBuffer(
    new Uint8Array(indices.buffer),
    count,
    4,
    Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
  )
  const reduced = new BufferGeometry()
  for (const [key, attr] of Object.entries(full.attributes)) reduced.setAttribute(key, attr)
  reduced.setIndex(new BufferAttribute(indices, 1))
  if (!full.boundingSphere) full.computeBoundingSphere()
  reduced.boundingSphere = full.boundingSphere
  return reduced
}

// At court distances the full G1 mesh spends millions of triangles on
// subpixel details. Switch individual links, with hysteresis, before culling.
// These buffers are visual only. Near the camera the original CAD is used.
export function courtDetail(scene: Scene) {
  const ready = fetch('/runtime/court-meshes.json').then((r) => r.json() as Promise<Indices>)
  Promise.all([ready, MeshoptDecoder.ready])
    .then(([table]) => {
      const cache = new Map<BufferGeometry, BufferGeometry>()
      const links: { mesh: Mesh; full: BufferGeometry; low: BufferGeometry }[] = []
      scene.traverse((mesh) => {
        if (!(mesh instanceof Mesh)) return
        const full: BufferGeometry = mesh.geometry
        const data = table[mesh.name + '/' + full.index?.count]
        if (!data) return
        const low = cache.get(full) ?? reduce(full, data)
        cache.set(full, low)
        links.push({ mesh, full, low })
      })
      const center = new Vector3()
      scene.onBeforeRender = (renderer, _, camera) => {
        const focal = renderer.domElement.height * camera.projectionMatrix.elements[5]
        for (const { mesh, full, low } of links) {
          const sphere = full.boundingSphere!
          center
            .copy(sphere.center)
            .applyMatrix4(mesh.matrixWorld)
            .applyMatrix4(camera.matrixWorldInverse)
          const radius = sphere.radius * mesh.matrixWorld.getMaxScaleOnAxis()
          const pixels = (radius * focal) / Math.max(0.001, -center.z - radius)
          mesh.geometry = pixels < (mesh.geometry === full ? 150 : 185) ? low : full
        }
      }
    })
    .catch((error) => {
      console.warn('Using full-detail G1 meshes for this court', error)
    })
}
