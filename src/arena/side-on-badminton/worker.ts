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
  type Drill,
  type Result,
  type WorkerCommand,
  type WorkerReply,
} from './contract'
import { createRally } from './rally.js'
import { createSideOnPhysics } from './physics.js'
import type { Service } from './match'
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
  rally: ReturnType<typeof createRally>,
  snapshot: ReturnType<ReturnType<typeof createRally>['snapshot']>,
  point: ReturnType<ReturnType<typeof createRally>['run']> | undefined,
  drill: Drill | undefined,
  cases: Case[] = [],
  prepared: Case[] = [],
  run: AsyncGenerator | undefined,
  running = false,
  paused = false,
  looping = false,
  initialized = false,
  attempt = 0,
  rate = 1,
  wallStarted = 0,
  wallAccumulated = 0,
  pending: WorkerCommand[] = []
const elapsed = () =>
  wallAccumulated + (running && !paused ? (performance.now() - wallStarted) / 1000 : 0)
function status(state: 'ready' | 'running' | 'paused' | 'finished', message: string) {
  send({ type: 'status', attempt, state, message })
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
  ctx.postMessage({ type: 'frame', attempt, frame }, [
    frame.bodyPos.buffer,
    frame.bodyQuat.buffer,
    frame.geomPos.buffer,
    frame.geomMat.buffer,
  ] as Transferable[])
}
function emitPoint(
  state: {
    contacts: { stroke: string; airborne?: boolean; player: number; exitSpeed: number }[]
    clearances: number[]
    winner: number | null
    reason: string
    landing: number[] | null
    netHit: boolean
  } = { contacts: [], clearances: [], winner: null, reason: '', landing: null, netHit: false },
  finished = false,
) {
  const last = state.contacts.at(-1)
  const frame: Frame = {
    ...snapshot(),
    wallSeconds: elapsed(),
    result: {
      ...emptyResult(),
      hit: !!last,
      active: !!last,
      legal: state.winner === 0,
      outgoing: state.clearances.at(-1) ?? null,
      episodes: state.contacts.length,
      landing: state.landing,
      netHit: state.netHit,
    },
    point: {
      player: last?.player ?? 0,
      stroke: last?.stroke ?? '',
      airborne: last?.airborne,
      speed: last?.exitSpeed ?? 0,
      winner: state.winner,
      reason: state.reason,
    },
    finished,
  }
  const poses = frame.opponent ? [frame, frame.opponent] : [frame]
  ctx.postMessage(
    { type: 'frame', attempt, frame },
    poses.flatMap((p) => [
      p.bodyPos.buffer,
      p.bodyQuat.buffer,
      p.geomPos.buffer,
      p.geomMat.buffer,
    ]) as Transferable[],
  )
}
function message() {
  if (drill === 'rally') return running ? 'Serving' : 'Ready to rally'
  if (drill) return running ? 'In play' : 'Ready'
  return running ? 'Returning the shuttle' : 'Ready to return'
}
async function init(service?: Service) {
  if (initialized) return
  const [court, xml, contractBytes, actorBytes, engine] = await Promise.all([
    loadExact('/arena/side-on-badminton/rally.xml', ASSETS.rally),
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
  const meta = physics.renderMeta()
  rally = createRally(engine, new TextDecoder().decode(court))
  snapshot = rally.snapshot(meta)
  drill = 'rally'
  rally.reset({ drill, seed: 1, ...service })
  send({
    type: 'ready',
    meta,
    labels: cases.map((c, i) =>
      i === 0 ? 'Standard lob' : `Lob ${String(Number(c.index) + 1).padStart(2, '0')}`,
    ),
  })
  emitPoint()
  status('ready', message())
}
async function command(c: WorkerCommand) {
  if (c.type === 'init') {
    await init(c.service)
    return
  }
  if (!physics) throw Error('Physical solver not ready')
  if (c.type === 'pause' && running && !paused) {
    wallAccumulated = elapsed()
    paused = true
    status('paused', 'Paused')
    return
  }
  if (c.type === 'resume' && running && paused) {
    paused = false
    wallStarted = performance.now()
    status('running', message())
    return
  }
  if (c.type === 'reset' || c.type === 'start') {
    attempt = c.attempt
    if (!Number.isInteger(c.index) || !cases[c.index]) throw Error('Unknown measured cold feed')
    if (run) await run.return(undefined)
    run = point = undefined
    drill = c.drill
    running = c.type === 'start'
    paused = false
    if (drill) {
      const options = { drill, seed: c.seed, policy: c.policy, ...c.service }
      rally.reset(options)
      rate = c.slow ? 0.5 : 1
      wallStarted = performance.now()
      wallAccumulated = 0
      if (running) point = rally.run(options, 120, true)
      emitPoint()
      status(running ? 'running' : 'ready', message())
      return
    }
    const feed = (prepared[c.index] ??= await physics.prepare(cases[c.index]))
    wallStarted = performance.now()
    wallAccumulated = 0
    physics.reset(feed)
    rate = c.slow ? 0.5 : 1
    // Sample at 120 Hz so a small delay in the worker doesn't cost a full
    // display frame. Half speed uses the same samples at 60 Hz wall time.
    if (running) run = physics.run(feed, c.passive ? 'passive' : 'active', 120)
    emit(emptyResult())
    status(running ? 'running' : 'ready', message())
  }
}
async function pump() {
  if (looping) return
  looping = true
  try {
    let lastYield = performance.now()
    while (pending.length || (running && !paused)) {
      while (pending.length) await command(pending.shift()!)
      if (!running || paused) continue
      if (point) {
        const step = point.next()
        if (step.done) {
          wallAccumulated = elapsed()
          running = false
          point = undefined
          const { winner, reason } = step.value
          const outcome =
            winner === null
              ? 'Time'
              : drill === 'rally'
                ? winner === 0
                  ? 'Blue scores'
                  : 'Orange scores'
                : winner === 0
                  ? 'In'
                  : reason === 'net'
                    ? 'Net'
                    : 'Miss'
          emitPoint(step.value, true)
          status('finished', outcome)
        } else {
          emitPoint(step.value)
          // Send closely spaced contact samples in one burst. One timer
          // per sample can stall the worker for longer than the collision.
          const wait = (rally.d.time / rate - elapsed()) * 1000
          if (wait >= 3 || performance.now() - lastYield >= 12) {
            await delay(Math.min(24, wait))
            lastYield = performance.now()
          }
        }
        continue
      }
      if (!run) throw Error('Missing badminton run')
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
        status('finished', r.legalReturn ? 'In bounds · recovered' : 'Missed return')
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
      await delay(Math.min(24, Math.max(0, (physics!.d.time / rate - elapsed()) * 1000)))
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
