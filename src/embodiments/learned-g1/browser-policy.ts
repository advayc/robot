import { loadMujoco } from '../../browser/mujoco'
import { verifyPolicy, type OfficialPolicy } from './world'

export async function fetchBytes(path: string) {
  const r = await fetch(path)
  if (!r.ok) throw new Error('Missing ' + path)
  return new Uint8Array(await r.arrayBuffer())
}

export async function loadG1Assets() {
  const base = '/policies/unitree-g1/'
  const [engine, raw, xml, onnx, glb] = await Promise.all([
    loadMujoco(),
    fetchBytes(base + 'manifest.json'),
    fetchBytes(base + 'physics.xml'),
    fetchBytes(base + 'velocity.onnx'),
    fetchBytes('/embodiments/g1.glb'),
  ])
  const manifest = await verifyPolicy(JSON.parse(new TextDecoder().decode(raw)), xml, onnx, glb)
  return { engine, manifest, xml, onnx, glb }
}

export async function loadG1Court<Plan>(
  path: string,
  verify: (raw: unknown, xml: Uint8Array, manifest: OfficialPolicy, onnx: Uint8Array) => Promise<Plan>,
) {
  const [{ engine, manifest, onnx, glb }, raw, xml] = await Promise.all([
    loadG1Assets(),
    fetchBytes(path + '.json'),
    fetchBytes(path + '.xml'),
  ])
  const plan = await verify(JSON.parse(new TextDecoder().decode(raw)), xml, manifest, onnx)
  return { engine, manifest, xml, onnx, glb, plan }
}
