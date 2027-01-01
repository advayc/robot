import type { Group } from 'three'
import type { Engine } from '../../sim/physics'
import { loadG1Court } from './browser-policy'
import { createG1Actor, type G1Actor } from '../../browser/g1-actor'
import type { G1Controller, Infer } from './controller'
import { loadOfficialVisual, type G1View } from './visual'
import type { OfficialPolicy } from './world'

export const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('learned-' + id) as T
export const btn = (id: string) => el<HTMLButtonElement>(id)
export function status(state: string, message: string) {
  const s = el('status')
  s.dataset.state = state
  if (s.textContent !== message) s.textContent = message
}
export function showMotion(
  time: number,
  r: { peakTilt: number; forceRatio: number },
  feet: boolean[],
  swings: number[],
) {
  el('time').textContent = time.toFixed(2) + ' s'
  el('contacts').textContent =
    feet.map((v) => (v ? '●' : '○')).join(' ') + ' · ' + swings.join('/') + ' swings'
  el('tilt').textContent = ((r.peakTilt * 180) / Math.PI).toFixed(1) + '°'
  el('force').textContent = (r.forceRatio * 100).toFixed(1) + '%'
}

type Court = G1Controller & { readonly finished: boolean; step(): Promise<boolean> }
type Drill<W> = {
  modeKey: 'defense' | 'soccer'
  initialMode: string
  stepsPerFrame: number
  ready: string
  running: string
  scenarios(world: W): number
  reset(world: W, lane: number, mode: string): void
  readings(world: W, mode: string): void
  done(world: W, mode: string): string
}

export async function startCourt<Plan, W extends Court>(
  path: string,
  verify: Parameters<typeof loadG1Court<Plan>>[1],
  World: new (engine: Engine, xml: string, plan: Plan, policy: OfficialPolicy, infer: Infer) => W,
  View: new (canvas: HTMLCanvasElement, world: W, visual: Group) => G1View,
  drill: Drill<W>,
) {
  let actor: G1Actor | undefined, world: W | undefined
  try {
    const { engine, manifest, xml, onnx, glb, plan } = await loadG1Court(path, verify)
    actor = await createG1Actor(onnx)
    world = new World(engine, new TextDecoder().decode(xml), plan, manifest, actor.infer)
    const view = new View(el<HTMLCanvasElement>('canvas'), world, await loadOfficialVisual(glb))
    play(world, view, drill)
  } catch (e) {
    await actor?.release()
    world?.dispose()
    showError(e)
  }
}

function showError(e: unknown) {
  el('error').hidden = false
  el('error').textContent = e instanceof Error ? e.message : String(e)
  status('error', 'Stopped · reset required')
}

function play<W extends Court>(world: W, view: G1View, drill: Drill<W>) {
  const select = el<HTMLSelectElement>('scenario')
  const modes = document.querySelectorAll<HTMLButtonElement>('[data-' + drill.modeKey + ']')
  const render = document.querySelector<HTMLButtonElement>('#learned-render')
  let lane = Number(select.value),
    mode = drill.initialMode
  let running = false,
    paused = false,
    pending = false,
    faulted = false,
    renderPaused = false
  let epoch = 0,
    acc = 0,
    last = performance.now(),
    dirty = true

  function refresh() {
    btn('start').disabled = running || faulted || world.finished
    btn('pause').disabled = !running
    btn('pause').textContent = paused ? 'Resume' : 'Pause'
    btn('reset').disabled = false
    select.disabled = running
    for (const b of modes) {
      b.disabled = running
      b.setAttribute('aria-pressed', String(b.dataset[drill.modeKey] === mode))
    }
    if (render) {
      render.disabled = false
      render.textContent = renderPaused ? 'Resume 3D drawing' : 'Pause 3D drawing'
      render.setAttribute('aria-pressed', String(renderPaused))
      el('render-status').textContent = renderPaused ? '3D frozen · physics continues' : '3D live'
      el('frozen-view').hidden = !renderPaused
    }
  }
  function readings() {
    drill.readings(world, mode)
    el('rate').textContent = running && !paused && acc > 0.2 ? '1× target · device lag' : '1× target'
  }
  function reset() {
    epoch++
    running = paused = faulted = renderPaused = false
    acc = 0
    select.value = String(lane)
    drill.reset(world, lane, mode)
    view.resetCamera()
    view.draw()
    readings()
    el('error').hidden = true
    status('ready', drill.ready)
    refresh()
  }
  function pause() {
    if (!running) return
    paused = !paused
    if (paused) {
      world.cancelPendingStep()
      // The last completed batch can be ahead of the displayed clock.
      readings()
    }
    acc = 0
    last = performance.now()
    status(paused ? 'paused' : 'running', paused ? 'Paused' : drill.running)
    refresh()
  }
  btn('start').addEventListener('click', () => {
    if (running || faulted || world.finished) return
    running = true
    paused = false
    acc = 0
    last = performance.now()
    status('running', drill.running)
    refresh()
  })
  btn('pause').addEventListener('click', pause)
  btn('reset').addEventListener('click', reset)
  render?.addEventListener('click', () => {
    renderPaused = !renderPaused
    if (!renderPaused) {
      view.draw(true)
      dirty = false
    }
    refresh()
  })
  select.addEventListener('change', () => {
    const next = Number(select.value)
    if (running || !Number.isInteger(next) || next < 0 || next >= drill.scenarios(world)) {
      select.value = String(lane)
      return
    }
    lane = next
    reset()
  })
  for (const b of modes)
    b.addEventListener('click', () => {
      if (running) return
      mode = b.dataset[drill.modeKey]!
      reset()
    })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running && !paused) pause()
  })

  async function advance() {
    if (pending) return
    pending = true
    const token = epoch
    try {
      let n = 0
      // Bound catch-up work per frame without dropping policy or solver ticks.
      while (
        acc >= world.policyStep &&
        running &&
        !paused &&
        !world.finished &&
        token === epoch &&
        n++ < drill.stepsPerFrame
      ) {
        if ((await world.step()) && token === epoch) {
          acc = Math.max(0, acc - world.policyStep)
          dirty = true
        }
      }
      if (token === epoch && world.finished) {
        running = false
        dirty = true
        status('done', drill.done(world, mode))
        readings()
        refresh()
      }
    } catch (e) {
      if (token === epoch) {
        epoch++
        running = paused = false
        faulted = true
        showError(e)
        refresh()
      }
    } finally {
      pending = false
    }
  }
  function frame(now: number) {
    const dt = Math.max(0, (now - last) / 1000)
    last = now
    if (running && !paused) {
      acc += dt
      void advance()
    }
    if (!renderPaused) view.draw(dirty)
    if (dirty || (running && !paused)) readings()
    dirty = false
    requestAnimationFrame(frame)
  }
  reset()
  requestAnimationFrame(frame)
}
