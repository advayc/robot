import './shell'
import { parse, conditional } from '../model/commands'
import { fitMovement } from '../model/movement'
import { SIZE, halfSpan, layout, cubeColors, palette, type Decision } from '../model/types'
import type { Robot } from '../sim/physics'
import type { Client } from '../model/client'

const $ = <E extends Element = HTMLElement>(s: string, root: ParentNode = document) =>
  root.querySelector<E>(s)!
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

/* Tokenizer: the simulator's clause parser and WordPiece tokenizer. */
let vocab: Map<string, number> | undefined
let ids: string[] = []
let tokenize: typeof import('../model/policy').tokenize | undefined
async function prepareTokens() {
  const [text, module] = await Promise.all([
    fetch(new URL('model/vocab.txt', document.baseURI)).then((r) => {
      if (!r.ok) throw new Error('Could not load the vocabulary.')
      return r.text()
    }),
    import('../model/policy'),
  ])
  ids = text.split(/\r?\n/)
  vocab = new Map(ids.map((w, i) => [w, i]))
  tokenize = module.tokenize
}
function renderTokens() {
  const list = $('#tokenizer .clauses')
  const input = $<HTMLInputElement>('#instruction').value
  if (!vocab || !tokenize) return
  try {
    const branch = conditional(input)
    const clauses = branch
      ? [
          ...parse(branch.predicate).map((c) => ({ c, label: 'If' })),
          ...parse(branch.yes).map((c) => ({ c, label: 'Then' })),
          ...(branch.no ? parse(branch.no).map((c) => ({ c, label: 'Otherwise' })) : []),
        ]
      : parse(input).map((c, i) => ({ c, label: 'Step ' + (i + 1) }))
    list.innerHTML = clauses
      .map(({ c, label }) => {
        const phrase = c.routine?.prompt ?? c.text
        const pieces = tokenize!(phrase, vocab!, 32)
        const tokens = pieces
          .map((id) => {
            const word = ids[id] ?? '?'
            const kind = id === 101 || id === 102 ? 'special' : word.startsWith('##') ? 'piece' : ''
            return `<span class="${kind}">${escape(word)}<small>${id}</small></span>`
          })
          .join('')
        const repeat = c.repeat > 1 ? `, repeated ${c.repeat} times` : ''
        const plan = c.routine ? `<br>Model input <code>${escape(phrase)}</code>` : ''
        return `<li><strong>${label}</strong> · <code>${escape(c.text)}</code>${repeat}${plan}<div class="tokens">${tokens}</div></li>`
      })
      .join('')
  } catch (error) {
    list.innerHTML = `<li class="lab-error">${escape((error as Error).message)}</li>`
  }
}
const instruction = $<HTMLInputElement>('#instruction')
instruction.addEventListener('input', renderTokens)
prepareTokens()
  .then(renderTokens)
  .catch((e) => ($('#tokenizer .clauses').innerHTML = `<li class="lab-error">${escape(e.message)}</li>`))

/* Camera demo: flat overhead fixture, identical to tests/harness.ts, fed to the shipped policy. */
const chooser = $<HTMLSelectElement>('#camera-robot')
const command = $<HTMLInputElement>('#command')
let robot = chooser.value as Robot
function scene(body: Robot) {
  const markers = layout(body)
  if (body === 'arms') {
    for (const [i, color] of cubeColors.entries()) markers.push({ color, x: -0.105, y: (1 - i) * 0.145 })
  }
  return markers
}
let S = halfSpan[robot]
let markers = scene(robot)
const canvas = $<HTMLCanvasElement>('#vision canvas')
const view = canvas.getContext('2d')!
const scale = 5
canvas.width = canvas.height = SIZE * scale
const frame = new Uint8Array(SIZE * SIZE * 4)
const raster = document.createElement('canvas')
raster.width = raster.height = SIZE
const rasterCtx = raster.getContext('2d')!
let heading = 0
let decision: Decision | undefined
let client: Client | undefined
let busy = false
let queued = false
const actions = [
  'hold',
  'walk',
  'creep',
  'turnL',
  'turnR',
  'adjustL',
  'adjustR',
  'trimL',
  'trimR',
  'curveL',
  'curveR',
]
const actionNames: Record<string, string> = {
  hold: 'hold',
  walk: 'walk',
  creep: 'creep',
  turnL: 'turn left',
  turnR: 'turn right',
  adjustL: 'adjust left',
  adjustR: 'adjust right',
  trimL: 'trim left',
  trimR: 'trim right',
  curveL: 'curve left',
  curveR: 'curve right',
}
$('#vision .motors').innerHTML = actions
  .map((a) => `<span data-action="${a}">${actionNames[a]}</span>`)
  .join('')

function paint() {
  frame.fill(218)
  for (const p of markers) {
    const block = robot === 'arms' && cubeColors.includes(p.color)
    const rgb = [1, 3, 5].map((i) => parseInt(palette[p.color].slice(i, i + 2), 16))
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const dx = ((x + 0.5) / 48 - 1) * S - p.x,
          dy = ((y + 0.5) / 48 - 1) * S - p.y
        const hit =
          robot !== 'arms'
            ? Math.hypot(dx, dy) < 0.09 * S
            : block
              ? Math.max(Math.abs(dx), Math.abs(dy)) < 0.0225
              : Math.hypot(dx, dy) < 0.052
        if (hit) frame.set(rgb, 4 * (y * SIZE + x))
      }
  }
  // The policy frame stores the bottom row first. Flip it for display.
  const image = rasterCtx.createImageData(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    image.data.set(frame.subarray((SIZE - 1 - y) * SIZE * 4, (SIZE - y) * SIZE * 4), y * SIZE * 4)
  rasterCtx.putImageData(image, 0, 0)
  view.imageSmoothingEnabled = false
  view.clearRect(0, 0, canvas.width, canvas.height)
  view.drawImage(raster, 0, 0, canvas.width, canvas.height)
  const px = (wx: number) => ((wx / S + 1) * canvas.width) / 2
  const py = (wy: number) => ((1 - wy / S) * canvas.height) / 2
  // Robot marker, drawn for you only. The policy image never includes the robot.
  if (robot !== 'arms') {
    const a = (heading * Math.PI) / 180
    const c = canvas.width / 2
    view.save()
    view.translate(c, c)
    view.rotate(-a)
    view.fillStyle = '#142019'
    view.beginPath()
    view.moveTo(18, 0)
    view.lineTo(-10, 11)
    view.lineTo(-4, 0)
    view.lineTo(-10, -11)
    view.closePath()
    view.fill()
    view.restore()
  }
  if (decision) {
    for (const o of decision.objects) {
      const x = px(o.x),
        y = py(o.y)
      view.strokeStyle = '#ffffff'
      view.lineWidth = 3
      view.beginPath()
      view.moveTo(x - 9, y)
      view.lineTo(x + 9, y)
      view.moveTo(x, y - 9)
      view.lineTo(x, y + 9)
      view.stroke()
    }
    for (const t of decision.targets) {
      if (!t) continue
      view.strokeStyle = '#142019'
      view.lineWidth = 2
      view.beginPath()
      view.arc(px(t.x), py(t.y), (robot === 'arms' ? 0.18 : 0.13) * (canvas.width / 2), 0, Math.PI * 2)
      view.stroke()
    }
  }
}

function show(d: Decision) {
  decision = d
  $('#out-task').textContent = d.skill
  $('#out-target').textContent =
    d.targets
      .map((target, i) =>
        target
          ? `${target.color} (${(target.x * 100).toFixed(0)}, ${(target.y * 100).toFixed(0)} cm)`
          : d.references[i]
            ? d.references[i] + ' unseen'
            : '',
      )
      .filter(Boolean)
      .join(' → ') || 'None'
  $('#out-seen').textContent = d.objects.map((o) => o.color).join(', ') || 'None'
  $('#out-conf').textContent = d.confidence.toFixed(2)
  const steering = robot !== 'arms' && ['go', 'face', 'between', 'home'].includes(d.skill)
  $('#vision .motors').hidden = !steering
  for (const el of document.querySelectorAll<HTMLElement>('#vision .motors span'))
    el.toggleAttribute('data-on', el.dataset.action === d.motor && steering)
  paint()
}

async function predict() {
  if (!client) return paint()
  if (busy) {
    queued = true
    return
  }
  busy = true
  const error = $('#vision-error')
  try {
    const branch = conditional(command.value)
    const [clause] = parse(branch?.predicate ?? command.value)
    const text = clause.routine?.prompt ?? clause.text
    const d = await client.predict({
      text,
      robot,
      pixels: frame,
      pose: { x: 0, y: 0, z: 0, yaw: (heading * Math.PI) / 180, tilt: 0 },
    })
    if (queued) return
    error.hidden = true
    $('#out-input').textContent = text
    show(d)
  } catch (e) {
    decision = undefined
    for (const field of document.querySelectorAll('#vision dd')) field.textContent = '—'
    $('#vision .motors').hidden = true
    paint()
    error.textContent = (e as Error).message
    error.hidden = false
  } finally {
    busy = false
    if (queued) {
      queued = false
      predict()
    }
  }
}

const load = $<HTMLButtonElement>('#load')
load.addEventListener('click', async () => {
  load.disabled = true
  load.textContent = 'Loading the model'
  try {
    const { Client } = await import('../model/client')
    const c = new Client()
    await c.ready
    client = c
    load.remove()
    paint()
    await predict()
  } catch (e) {
    load.disabled = false
    load.textContent = 'Try loading again'
    const error = $('#vision-error')
    error.textContent = (e as Error).message
    error.hidden = false
  }
})
$<HTMLInputElement>('#heading').addEventListener('input', (e) => {
  heading = +(e.target as HTMLInputElement).value
  predict()
})
let typing = 0
command.addEventListener('input', () => {
  clearTimeout(typing)
  typing = window.setTimeout(predict, 250)
})

let dragging: (typeof markers)[number] | undefined
chooser.addEventListener('change', () => {
  robot = chooser.value as Robot
  S = halfSpan[robot]
  markers = scene(robot)
  heading = 0
  dragging = undefined
  decision = undefined
  $('#camera-heading').hidden = robot === 'arms'
  $<HTMLInputElement>('#heading').value = '0'
  if (robot === 'arms' && command.value === 'go to blue') command.value = 'stack red on green'
  else if (robot !== 'arms' && command.value === 'stack red on green') command.value = 'go to blue'
  paint()
  void predict()
})
const world = (ev: PointerEvent) => {
  const r = canvas.getBoundingClientRect()
  return {
    x: (((ev.clientX - r.left) / r.width) * 2 - 1) * S,
    y: (1 - ((ev.clientY - r.top) / r.height) * 2) * S,
  }
}
canvas.addEventListener('pointerdown', (ev) => {
  const p = world(ev)
  dragging = markers.find((m) => Math.hypot(m.x - p.x, m.y - p.y) < 0.14 * S)
  if (dragging) canvas.setPointerCapture(ev.pointerId)
})
canvas.addEventListener('pointermove', (ev) => {
  if (!dragging) return
  const p = world(ev)
  const lim = 0.88 * S
  dragging.x = Math.max(-lim, Math.min(lim, p.x))
  dragging.y = Math.max(-lim, Math.min(lim, p.y))
  paint()
  predict()
})
canvas.addEventListener('pointerup', () => (dragging = undefined))
canvas.addEventListener('pointercancel', () => (dragging = undefined))
paint()

/* Movement fitting: the simulator's fitMovement with the biped's seven joints. */
const neutral = [0, 0, 0, 0, 0, 0, 0]
const joints = ['right_hip', 'right_foot', 'left_hip', 'left_foot', 'left_hand', 'right_hand', 'neck']
const hand = 5
const limits = [-151, 91]
const angles = [-60, -130, -95]
const seconds = 0.8
const sliders = $('#poses .sliders')
sliders.innerHTML = angles
  .map(
    (v, i) => `<div><label for="pose-${i}">Pose ${i + 1}, right hand</label>
      <input id="pose-${i}" type="range" min="${limits[0]}" max="${limits[1]}" value="${v}" step="1" />
      <output for="pose-${i}">${v}°</output></div>`,
  )
  .join('')
const svg = $<SVGSVGElement>('#poses svg')
const W = 640,
  H = 240,
  pad = { l: 44, r: 12, t: 12, b: 30 }
let movement: ReturnType<typeof fitMovement>
function fit() {
  movement = fitMovement({
    joints,
    neutral,
    poses: angles.map((deg) => {
      const targets = neutral.slice()
      targets[hand] = (deg * Math.PI) / 180
      return { targets, seconds }
    }),
  })
}
function draw(playhead?: number) {
  const { trajectory, channels, seconds: total } = movement
  const n = trajectory.length / channels
  const x = (t: number) => pad.l + (t / total) * (W - pad.l - pad.r)
  const y = (deg: number) => pad.t + ((limits[1] - deg) / (limits[1] - limits[0])) * (H - pad.t - pad.b)
  const points = Array.from({ length: n }, (_, k) => {
    const deg = (trajectory[k * channels + hand] * 180) / Math.PI
    return `${x((k / (n - 1)) * total).toFixed(1)},${y(deg).toFixed(1)}`
  }).join(' ')
  const ticks = [-150, -90, -30, 0, 30, 90]
  const grid = ticks
    .map(
      (d) =>
        `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(d)}" y2="${y(d)}" stroke="var(--line)" />
         <text x="${pad.l - 8}" y="${y(d) + 4}" text-anchor="end" font-size="11" fill="var(--muted)" font-family="var(--mono)">${d}°</text>`,
    )
    .join('')
  const secondsAxis = Array.from(
    { length: Math.floor(total) + 1 },
    (_, s) =>
      `<text x="${x(s)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)" font-family="var(--mono)">${s} s</text>`,
  ).join('')
  const poseMarks = angles
    .map((deg, i) => {
      const t = (i + 1) * seconds
      return `<rect x="${x(t) - 5}" y="${y(deg) - 5}" width="10" height="10" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.5" />`
    })
    .join('')
  let head = ''
  if (playhead !== undefined) {
    const k = Math.min(n - 1, Math.round(playhead * (n - 1)))
    const deg = (trajectory[k * channels + hand] * 180) / Math.PI
    head = `<line x1="${x(playhead * total)}" x2="${x(playhead * total)}" y1="${pad.t}" y2="${H - pad.b}" stroke="var(--green)" />
      <circle cx="${x(playhead * total)}" cy="${y(deg)}" r="5" fill="var(--green)" />`
  }
  svg.innerHTML = `${grid}${secondsAxis}<polyline points="${points}" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linejoin="round" />${poseMarks}${head}`
}
sliders.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement
  const i = +input.id.split('-')[1]
  angles[i] = +input.value
  input.nextElementSibling!.textContent = `${input.value}°`
  fit()
  draw()
})
$('#play').addEventListener('click', () => {
  if (reduced) return draw(1)
  const start = performance.now()
  const step = (now: number) => {
    const f = Math.min(1, (now - start) / (movement.seconds * 1000))
    draw(f)
    if (f < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
})
fit()
draw()
