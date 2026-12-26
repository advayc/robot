import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import ortBinary from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import {
  ASSETS,
  loadExact,
  validateContract,
  emptyResult,
  type Contract,
  type Case,
  type Frame,
  type Result,
  type WorkerCommand,
  type WorkerReply,
} from './contract'
import { createSideOnPhysics } from './physics.js'
const ctx = self as unknown as {
  postMessage: (value: WorkerReply, transfer?: Transferable[]) => void
  onmessage: (ev: MessageEvent<WorkerCommand>) => void
  location: Location
}
ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
ort.env.wasm.wasmPaths = { wasm: new URL(ortBinary, ctx.location.href).href }
const send = (value: WorkerReply) => ctx.postMessage(value),
  delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))
let physics: ReturnType<typeof createSideOnPhysics> | undefined,
  cases: Case[] = [],
  run: AsyncGenerator | undefined,
  running = false,
  paused = false,
  looping = false,
  initialized = false,
  wallStarted = 0,
  wallAccumulated = 0,
  pending: WorkerCommand[] = []
const elapsed = () =>
  wallAccumulated + (running && !paused ? (performance.now() - wallStarted) / 1000 : 0)
function status(state: 'ready' | 'running' | 'paused' | 'finished', message: string) {
  send({ type: 'status', state, message })
}
function emit(result: Result, finished = false) {
  const d = physics!.d
  const frame: Frame = {
    time: d.time,
    wallSeconds: elapsed(),
    bodyPos: Float64Array.from(d.xpos),
    bodyQuat: Float64Array.from(d.xquat),
    geomPos: Float64Array.from(d.geom_xpos),
    geomMat: Float64Array.from(d.geom_xmat),
    result,
    finished,
  }
  ctx.postMessage({ type: 'frame', frame }, [
    frame.bodyPos.buffer,
    frame.bodyQuat.buffer,
    frame.geomPos.buffer,
    frame.geomMat.buffer,
  ] as Transferable[])
}
async function init() {
  if (initialized) return
  const [xml, contractBytes, actorBytes, engine] = await Promise.all([
    loadExact('/arena/side-on-badminton/g1-side-on-badminton.xml', ASSETS.xml),
    loadExact('/arena/side-on-badminton/g1-side-on-badminton.json', ASSETS.contract),
    loadExact('/policies/unitree-g1/velocity.onnx', ASSETS.actor),
    load({ locateFile: (p: string) => (p.endsWith('.wasm') ? binary : p) }),
  ])
  const contract = JSON.parse(new TextDecoder().decode(contractBytes)) as Contract
  cases = validateContract(contract)
  const actor = await ort.InferenceSession.create(actorBytes, { executionProviders: ['wasm'] })
  if (actor.inputNames.join() !== 'obs' || actor.outputNames.join() !== 'actions')
    throw Error('Pinned source actor tensor ABI mismatch')
  const m = engine.MjModel.from_xml_string(new TextDecoder().decode(xml)),
    d = new engine.MjData(m)
  physics = createSideOnPhysics(engine, m, d, contract, actor, ort)
  initialized = true
  physics.reset(cases[0])
  send({
    type: 'ready',
    meta: physics.renderMeta(),
    labels: cases.map((c, i) =>
      i === 0
        ? 'Calibrated incoming lob'
        : `Held-out feed ${String(Number(c.index) + 1).padStart(2, '0')}`,
    ),
  })
  emit(emptyResult())
  status('ready', 'Measured side-on cold grip ready')
}
async function command(c: WorkerCommand) {
  if (c.type === 'init') {
    await init()
    return
  }
  if (!physics) throw Error('Physical solver not ready')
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
    if (!Number.isInteger(c.index) || !cases[c.index]) throw Error('Unknown measured cold feed')
    if (run) await run.return(undefined)
    run = undefined
    running = c.type === 'start'
    paused = false
    wallStarted = performance.now()
    wallAccumulated = 0
    physics.reset(cases[c.index])
    if (running) run = physics.run(cases[c.index], c.passive ? 'passive' : 'active')
    emit(emptyResult())
    status(
      running ? 'running' : 'ready',
      running ? 'Physical return running' : 'Measured side-on cold grip ready',
    )
  }
}
async function pump() {
  if (looping) return
  looping = true
  try {
    while (pending.length || (running && !paused)) {
      while (pending.length) await command(pending.shift()!)
      if (!running || paused || !run) continue
      const step = await run.next()
      const r = step.value
      if (step.done) {
        wallAccumulated = elapsed()
        running = false
        emit(
          {
            hit: !!r.firstContactPair,
            active: r.activePhysicalRacketContact,
            incoming: r.incomingClearanceM,
            outgoing: r.clearanceM,
            legal: r.legalReturn,
            recovered: r.recovered,
            retained: r.retainedGrip,
            energy: r.actualImpactPassivity,
            netHit: r.incomingNetHit || r.outgoingNetHit,
            normalCOR: r.impactRelativeNormal?.normalCOR ?? null,
            episodes: r.impactEpisodes,
            landing: r.landing,
          },
          true,
        )
        status('finished', r.legalReturn ? 'Legal return · upright recovery' : 'Return not qualified')
        run = undefined
        continue
      }
      emit({
        hit: r.hit,
        active: r.active,
        incoming: r.incoming,
        outgoing: r.outgoing,
        legal: false,
        recovered: false,
        retained: false,
        energy: r.impactPassivity,
        netHit: r.netHit,
        normalCOR: r.impactRatio,
        episodes: r.episodes,
        landing: r.landing,
      })
      await delay(Math.min(24, Math.max(0, physics!.d.time * 1000 - elapsed() * 1000)))
    }
  } catch (e) {
    running = paused = false
    pending = []
    send({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  } finally {
    looping = false
    if (pending.length) void pump()
  }
}
ctx.onmessage = ({ data }) => {
  pending.push(data)
  void pump()
}
