import './training.css'
import { ASSETS, type Drill, type Policy } from './contract'
import { DRILLS } from './rally.js'
import {
  feedSeed,
  inBounds,
  trialCount,
  validPolicy,
  type Comparison,
  type Session,
  type Trial,
  type Update,
} from './training-loop'

const storageKey = 'badminton.training.v1.' + ASSETS.rally
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function restore(): Session['policies'] {
  const policies: Session['policies'] = {}
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}')
    for (const drill of DRILLS) if (validPolicy(saved[drill])) policies[drill] = saved[drill]
  } catch {
    // Storage may be disabled for a private window or a local export.
  }
  return policies
}

export function initTraining(replay: (drill: Drill, seed: number, policy: Policy) => void) {
  const root = document.getElementById('bd-training')!
  root.innerHTML = `<details>
    <summary>Shot training <span id="bd-saved"></span></summary>
    <form>
      <label>Drill<select id="bd-drill"><option value="mixed">All drills</option></select></label>
      <label>Mode<select id="bd-operation"><option value="simulate">Simulate</option><option value="train">Train</option></select></label>
      <label>Trials<input id="bd-count" type="number" min="1" max="500" value="18" required /></label>
      <label>Seed<input id="bd-seed" type="number" min="0" max="4294967295" value="17" required /></label>
      <button class="button primary" id="bd-run" type="submit">Run batch</button>
      <button class="button" id="bd-stop" type="button" hidden>Stop</button>
      <button class="button" id="bd-clear" type="button">Reset training</button>
    </form>
    <p id="bd-objective"></p>
    <progress id="bd-progress" aria-label="Trials complete" value="0" hidden></progress>
    <div class="bd-report">
      <span role="status" id="bd-summary"></span>
      <button id="bd-export" class="button" type="button" hidden>Export JSON</button>
    </div>
    <div id="bd-gains"></div>
    <div class="bd-results" hidden>
      <table aria-label="Simulated shots">
        <thead><tr><th>Trial</th><th>Drill</th><th>Result</th><th>Hits</th><th><span class="visually-hidden">Playback</span></th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
  </details>`
  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById('bd-' + id) as T
  const form = root.querySelector('form')!
  const drill = byId<HTMLSelectElement>('drill')
  const mode = byId<HTMLSelectElement>('operation')
  const count = byId<HTMLInputElement>('count')
  const seed = byId<HTMLInputElement>('seed')
  const run = byId<HTMLButtonElement>('run')
  const stop = byId('stop')
  const summary = byId('summary')
  const progress = byId<HTMLProgressElement>('progress')
  const save = byId('export')
  const body = root.querySelector('tbody')!
  const table = body.closest<HTMLElement>('.bd-results')!
  let worker: Worker | undefined
  let policies = restore()
  let session: Session | undefined
  let trials: Trial[] = []
  let validation: Comparison[] = []
  for (const name of DRILLS) drill.add(new Option(title(name), name))

  function settings(): Session {
    return {
      mode: mode.value as Session['mode'],
      drill: drill.value as Session['drill'],
      seed: seed.valueAsNumber,
      count: count.valueAsNumber,
      policies,
    }
  }

  function controls() {
    const training = mode.value === 'train'
    const n = Object.keys(policies).length
    byId('saved').textContent = n ? ' · ' + n + ' fitted' : ''
    count.closest('label')!.hidden = training
    for (const field of [count, seed, drill, mode])
      field.disabled = !!worker || (field === count && training)
    run.hidden = !!worker
    stop.hidden = !worker
    run.textContent = training ? 'Train 5 rounds' : 'Run batch'
    byId('objective').textContent = training
      ? `${trialCount(settings())} trials · Tune racket angle and speed. Test on four new feeds per drill.`
      : 'Simulate feeds locally. Replay any trial on court.'
  }
  function finish(text: string) {
    worker?.terminate()
    worker = undefined
    summary.textContent = text
    controls()
  }
  function clearRows() {
    trials = []
    validation = []
    body.replaceChildren()
    progress.value = 0
    progress.hidden = table.hidden = save.hidden = true
    byId('gains').replaceChildren()
  }
  function append(t: Trial) {
    trials.push(t)
    progress.value = trials.length
    table.hidden = save.hidden = false
    const row = body.insertRow()
    const label = t.phase === 'Fit' ? 'Fit ' + t.round : t.phase
    row.insertCell().textContent = label + ' · ' + trials.length
    row.insertCell().textContent = title(t.drill) + ' #' + t.seed
    row.insertCell().textContent =
      t.drill === 'rally'
        ? t.outcome.reason
        : inBounds(t.outcome)
          ? 'In · ' + t.error?.toFixed(2) + ' m off target'
          : t.outcome.reason
    row.insertCell().textContent = String(t.outcome.contacts.length)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Replay'
    button.setAttribute('aria-label', 'Replay ' + t.drill + ' trial ' + trials.length)
    button.onclick = () => replay(t.drill, t.seed, t.policy)
    row.insertCell().append(button)
  }
  function complete(event: Extract<Update, { type: 'done' }>) {
    policies = event.policies
    validation = event.validation
    if (!validation.length) {
      const shots = trials.filter((t) => t.drill !== 'rally')
      const longest = trials.reduce(
        (best, t) => (t.drill === 'rally' ? Math.max(best, t.outcome.contacts.length) : best),
        0,
      )
      const parts = [trials.length + ' trials']
      if (shots.length)
        parts.push(shots.filter((t) => inBounds(t.outcome)).length + '/' + shots.length + ' in bounds')
      if (longest) parts.push('Longest rally ' + longest)
      finish(parts.join(' · '))
      return
    }
    for (const { drill, before, after, accepted } of validation) {
      const item = document.createElement('span')
      const metric = ({ legal, mean }: Comparison['before']) =>
        drill === 'rally'
          ? mean.toFixed(2) + ' clearances'
          : legal
            ? legal + ' in, ' + mean.toFixed(2) + ' m off'
            : 'No returns in'
      item.textContent = `${title(drill)} · ${metric(before)} → ${metric(after)} · ${accepted ? 'Applied' : 'Unchanged'}`
      byId('gains').append(item)
    }
    let message =
      validation.filter((v) => v.accepted).length + ' of ' + validation.length + ' drills improved'
    try {
      localStorage.setItem(storageKey, JSON.stringify(policies))
    } catch {
      message += ' · Session only'
    }
    seed.value = String(feedSeed(seed.valueAsNumber, trials.length))
    finish(message)
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    if (worker) return
    clearRows()
    session = settings()
    progress.max = trialCount(session)
    progress.hidden = false
    summary.textContent = 'Loading MuJoCo…'
    try {
      const job = new Worker('/runtime/side-on-badminton-training.js', {
        type: 'module',
        name: 'badminton-training',
      })
      worker = job
      controls()
      job.onmessage = ({ data }: MessageEvent<Update>) => {
        if (job !== worker) return
        if (data.type === 'error') finish(data.message)
        else if (data.type === 'done') complete(data)
        else {
          append(data.trial)
          summary.textContent = `${trials.length} / ${progress.max} · ${title(data.trial.drill)}`
        }
      }
      job.onerror = (err) => {
        if (job === worker) finish(err.message || 'Could not load training worker')
      }
      job.postMessage(session)
    } catch (err) {
      finish(String(err))
    }
  }
  save.onclick = () => {
    const blob = new Blob(
      [JSON.stringify({ assets: ASSETS, session, policies, validation, trials }, null, 2)],
      { type: 'application/json' },
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'badminton-' + session?.seed + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  stop.onclick = () => finish('Stopped · ' + trials.length + ' trials')
  byId('clear').onclick = () => {
    clearRows()
    policies = {}
    try {
      localStorage.removeItem(storageKey)
    } catch {
      /* Session only */
    }
    form.reset()
    finish('Training reset')
  }
  mode.onchange = drill.onchange = controls
  window.addEventListener('pagehide', () => {
    if (worker) finish('Stopped')
  })
  controls()
  return (drill: Drill) => policies[drill]
}
