// Keep the original visual triangles while compressing the browser asset.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
})
const kind = process.argv[2] ?? 'go2'
if (!['go2', 'g1', 'g1-hands'].includes(kind)) throw new Error('Unsupported embodiment')
const path = 'public/embodiments/' + kind + '.glb'
const doc = await io.read(path)
for (const material of doc.getRoot().listMaterials()) {
  const srgb = material.getBaseColorFactor()
  material.setBaseColorFactor(
    srgb.map((v, i) => (i === 3 ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)),
  )
}
await doc.transform(
  weld(),
  dedup(),
  meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16 }),
)
await io.write(path, doc)
const meta = 'public/embodiments/' + kind + '.json'
const spec = JSON.parse(await readFile(meta, 'utf8'))
spec.glbSha256 = createHash('sha256')
  .update(await readFile(path))
  .digest('hex')
await writeFile(meta, JSON.stringify(spec, null, 2) + '\n')
console.log('Compressed visual asset', (await readFile(path)).byteLength)
