import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { withWasm } from '../browser/wasm'
import { type Gait, type Library, type Robot, World } from './physics'

const engine = withWasm(binary, async (source) => {
  const wasm = await source
  return load(typeof wasm === 'string' ? { locateFile: () => wasm } : { wasmBinary: wasm })
})

// Only the five built-in definitions live for the tab. Never cache a World or its WASM handles.
type RobotFile = Robot | 'quad4'
const definitions = new Map<RobotFile, { xml: string; library?: Library }>()
const actuators: Record<RobotFile, number> = { biped: 7, quad4: 4, quad: 6, spot: 12, arms: 18 }
const gaits: Gait[] = ['walk', 'creep', 'turn', 'adjust', 'trim', 'curve', 'sidestep']

async function read(path: string) {
  const r = await fetch(import.meta.env.BASE_URL + 'robots/' + path)
  if (!r.ok) throw new Error('Could not load ' + path)
  return r.text()
}

function vector(row: number[], width: number) {
  return Array.isArray(row) && row.length === width && row.every(Number.isFinite)
}

async function readDefinition(file: RobotFile) {
  const [xml, actions] = await Promise.all([
    read(file + '.xml'),
    file === 'spot' || file === 'arms' ? undefined : read(file + '.json'),
  ])
  if (actions === undefined) return { xml }
  const library: Library = JSON.parse(actions)
  for (const name of gaits) {
    const gait = library?.[name]
    if (
      !Array.isArray(gait?.ctrl) ||
      !gait.ctrl.length ||
      !gait.ctrl.every((row) => vector(row, actuators[file])) ||
      !vector(gait.mean, 3)
    )
      throw new Error('Invalid ' + name + ' gait in ' + file + '.json')
  }
  return { xml, library }
}

export async function loadWorld(kind: Robot, quadServos: 4 | 6 = 4, mount?: (w: World) => Promise<void>) {
  const file = kind === 'quad' && quadServos === 4 ? 'quad4' : kind
  const [mj, definition] = await Promise.all([engine, definitions.get(file) ?? readDefinition(file)])
  const w = new World(mj, kind, definition.xml, definition.library)
  try {
    if (w.m.nu !== actuators[file]) throw new Error('Unexpected actuator count in ' + file + '.xml')
    // A valid XML document can still be incompatible with the robot's meshes.
    if (mount) await mount(w)
    definitions.set(file, definition)
    return w
  } catch (error) {
    w.dispose()
    throw error
  }
}
