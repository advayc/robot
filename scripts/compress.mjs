// Run immediately after scripts/menagerie.py. All original triangles are retained.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
})
for (const id of ['panda', 'spot']) {
  const path = 'public/robots/' + id + '.glb'
  const doc = await io.read(path)
  for (const m of doc.getRoot().listMaterials()) {
    // Palette entries are specified in sRGB. glTF PBR baseColorFactor is linear.
    const srgb = m.getBaseColorFactor()
    m.setBaseColorFactor(
      srgb.map((v, i) => (i === 3 ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)),
    )
  }
  await doc.transform(
    weld(),
    dedup(),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16 }),
  )
  await io.write(path, doc)
}
