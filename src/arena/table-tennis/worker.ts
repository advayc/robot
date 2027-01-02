import { loadMujoco } from '../../browser/mujoco'
import { createG1Actor } from '../../browser/g1-actor'
import {
  TABLE_ASSETS,
  loadExact,
  validateTableContract,
  type Bank,
  type ColdContract,
  type Case,
  type WorkerCommand,
  type WorkerReply,
  type Frame,
} from './contract'
import { TableTennisPhysics } from './physics'
const ctx = self as unknown as {
  postMessage: (value: WorkerReply, transfer?: Transferable[]) => void
  onmessage: (ev: MessageEvent<WorkerCommand>) => void
}
const send = (value: WorkerReply) => ctx.postMessage(value),
  delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))
let physics: TableTennisPhysics | undefined,
  cases: Case[] = [],
  running = false,
  paused = false,
  looping = false,
  initialized = false,
  wallStarted = 0,
  wallAccumulated = 0
let pending: WorkerCommand[] = []
const elapsed = () =>
  wallAccumulated + (running && !paused ? (performance.now() - wallStarted) / 1000 : 0)
function emit(frame: Frame) {
  ctx.postMessage({ type: 'frame', frame }, [
    frame.bodyPos.buffer,
    frame.bodyQuat.buffer,
    frame.geomPos.buffer,
    frame.geomMat.buffer,
  ] as Transferable[])
}
function status(state: 'ready' | 'running' | 'paused' | 'finished', message: string) {
  send({ type: 'status', state, message })
}
async function init() {
  if (initialized) return
  const [xml, contractBytes, bankBytes, actorBytes, engine] = await Promise.all([
    loadExact('/arena/table-tennis/g1-table-tennis.xml', TABLE_ASSETS.xml),
    loadExact('/arena/table-tennis/g1-table-tennis.json', TABLE_ASSETS.nominal),
    loadExact('/arena/table-tennis/independent-cases.json', TABLE_ASSETS.independent),
    loadExact('/policies/unitree-g1/velocity.onnx', TABLE_ASSETS.actor),
    loadMujoco(),
  ])
  const contract = JSON.parse(new TextDecoder().decode(contractBytes)) as ColdContract,
    bank = JSON.parse(new TextDecoder().decode(bankBytes)) as Bank
  cases = validateTableContract(contract, bank)
  const actor = await createG1Actor(actorBytes)
  const m = engine.MjModel.from_xml_string(new TextDecoder().decode(xml)),
    d = new engine.MjData(m)
  physics = new TableTennisPhysics(engine, m, d, contract, actor.infer)
  initialized = true
  physics.reset(cases[0], false)
  send({ type: 'ready', meta: physics.renderMeta(), labels: cases.map((c) => c.label) })
  emit(physics.frame(0))
  status('ready', 'Measured cold grip ready')
}
async function command(c: WorkerCommand) {
  if (c.type === 'init') {
    await init()
    return
  }
  if (!physics) throw Error('Simulator not ready')
  if (c.type === 'pause' && running && !paused) {
    wallAccumulated = elapsed()
    paused = true
    status('paused', 'Paused · physical time frozen')
    return
  }
  if (c.type === 'resume' && running && paused) {
    paused = false
    wallStarted = performance.now()
    status('running', 'Physical return running')
    return
  }
  if (c.type === 'reset' || c.type === 'start') {
    if (!Number.isInteger(c.index) || !cases[c.index]) throw Error('Unknown fixed feed')
    running = c.type === 'start'
    paused = false
    wallAccumulated = 0
    wallStarted = performance.now()
    physics.reset(cases[c.index], c.passive)
    emit(physics.frame(0))
    status(
      running ? 'running' : 'ready',
      running ? 'Physical return running' : 'Measured cold grip ready',
    )
  }
}
async function pump() {
  if (looping) return
  looping = true
  try {
    while (pending.length || (running && !paused)) {
      while (pending.length) await command(pending.shift()!)
      if (!running || paused) continue
      const world = physics!
      await world.advance(80, () => emit(world.frame(elapsed())))
      if (world.finished) {
        wallAccumulated = elapsed()
        running = false
        status(
          'finished',
          world.result().legal ? 'Legal return · upright recovery' : 'Return not qualified',
        )
        continue
      }
      // Pace only when physical simulation runs ahead of wall time. Never skip
      // solver ticks, enlarge dt, or change gravity to fake realtime. If slower,
      // the UI displays the actual measured simulated/wall-time ratio.
      await delay(Math.min(24, world.d.time * 1000 - elapsed() * 1000))
    }
  } catch (e) {
    running = paused = false
    pending = []
    send({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  } finally {
    looping = false
  }
}
ctx.onmessage = ({ data }) => {
  pending.push(data)
  void pump()
}
