// Keep the verified CAD vertices, normals, origins and close-up geometry.
// Only the triangle list changes when a link is small on screen.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { writeFile } from 'node:fs/promises'

export async function buildCourtMeshes(dir) {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
  })
  const meshes = {}
  for (const id of ['g1', 'g1-hands']) {
    const doc = await io.read('public/embodiments/' + id + '.glb')
    for (const mesh of doc.getRoot().listMeshes()) {
      const primitive = mesh.listPrimitives()[0]
      const indices = new Uint32Array(primitive.getIndices().getArray())
      if (indices.length <= 3600) continue
      const unpack = (name) => {
        const attribute = primitive.getAttribute(name)
        const data = new Float32Array(attribute.getCount() * 3)
        for (let i = 0; i < attribute.getCount(); i++) data.set(attribute.getElement(i, []), 3 * i)
        return data
      }
      const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
        indices,
        unpack('POSITION'),
        3,
        unpack('NORMAL'),
        3,
        [0.025, 0.025, 0.025],
        null,
        Math.max(2700, 3 * Math.floor(indices.length / 30)),
        0.003,
        ['Permissive'],
      )
      const encoded = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(reduced.buffer), reduced.length, 4)
      for (const node of doc.getRoot().listNodes()) {
        if (node.getMesh() !== mesh) continue
        meshes[node.getName() + '/' + indices.length] = [
          reduced.length,
          Buffer.from(encoded).toString('base64'),
        ]
      }
    }
  }
  await writeFile(dir + '/court-meshes.json', JSON.stringify(meshes))
}
