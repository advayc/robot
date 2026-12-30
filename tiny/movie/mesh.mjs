// Expand the repository's own quantized, meshopt-compressed G1 once for offline rendering.
import { readFileSync, writeFileSync } from 'node:fs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Vector3, Matrix3 } from 'three'

const file = readFileSync(process.argv[2])
const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.length)
const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, '')
scene.updateMatrixWorld(true)
const header = []
const data = []
scene.traverse(obj => {
  if (!obj.isMesh) return
  const { position, normal } = obj.geometry.attributes
  const xyz = new Vector3()
  const m = new Matrix3().getNormalMatrix(obj.matrixWorld)
  const v = new Float32Array(position.count * 6)
  for (let i = 0; i < position.count; i++) {
    xyz.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld).toArray(v, i * 6)
    xyz.fromBufferAttribute(normal, i).applyMatrix3(m).normalize().toArray(v, i * 6 + 3)
  }
  const ids = Uint32Array.from(obj.geometry.index.array)
  const [body, paint] = obj.name.split('__')
  header.push({ body, paint, vertices: position.count, indices: ids.length })
  data.push(Buffer.from(v.buffer), Buffer.from(ids.buffer))
})
writeFileSync(process.argv[3], Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), ...data]))
