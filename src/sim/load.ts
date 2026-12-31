import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { withWasm } from '../browser/wasm'
import { type Robot, World } from './physics'

const engine = withWasm(binary, async (path) => {
  const url = await path
  return load({ locateFile: () => url })
})

async function read(path: string) {
  const r = await fetch(import.meta.env.BASE_URL + 'robots/' + path)
  if (!r.ok) throw new Error('Could not load ' + path)
  return r.text()
}
export async function loadWorld(kind: Robot, quadServos: 4 | 6 = 4) {
  const file = kind === 'quad' && quadServos === 4 ? 'quad4' : kind
  const [mj, xml, actions] = await Promise.all([
    engine,
    read(file + '.xml'),
    kind === 'biped' || kind === 'quad' ? read(file + '.json') : null,
  ])
  return new World(mj, kind, xml, actions ? JSON.parse(actions) : undefined)
}
