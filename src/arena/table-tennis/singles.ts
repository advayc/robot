import { PointPlayback } from './playback'
import { mountCoach } from '../coach'
import { Group, Mesh, MeshStandardMaterial } from 'three'
import { loadG1Visual, playerLinks, type G1Visual } from '../humanoid/gym'
import { Court } from './court'
import { dt } from './flight'
import { Match, type Format } from './match'
import { Rally } from './rally'
import { names } from './score'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const display = (node: HTMLElement, text: string) => {
  if (node.textContent !== text) node.textContent = text
}

// A fixed match grip fitted to the G1 finger meshes. The lab simulates the grasp.
export function closeGrip(parts: Map<string, Group>, hands: Group) {
  const links = new Map<string, Group>()
  hands.traverse((obj) => {
    if (!(obj instanceof Mesh)) return
    const name = obj.name.split('__')[0]
    if (!name.startsWith('right_')) return
    const mesh = obj.clone()
    const rubber = /_(?:thumb_2|index_1|middle_1)_link$/.test(name)
    mesh.material = new MeshStandardMaterial({
      color: rubber ? 0x454e5a : 0xe1e5ea,
      metalness: 0.26,
      roughness: 0.42,
    })
    // The glTF mesh transform decodes quantized vertex positions. Keep
    // that transform on the mesh, outside the articulated joint chain.
    links.set(name, new Group().add(mesh))
  })
  const palm = links.get('right_wrist_yaw_link')!
  const finger = (parent: Group, name: string, x: number, y: number, z: number, angle: number) => {
    const child = links.get('right_hand_' + name + '_link')!
    child.position.set(x, y, z)
    child.rotation.z = angle
    parent.add(child)
    return child
  }
  // Find contact on the 21 mm handle at local (99, 31) mm, allowing
  // for the player's 1.48 scale. Angles are within the G1 joint ranges.
  const thumb = finger(palm, 'thumb_0', 0.067, -0.003, 0, 0)
  const knuckle = finger(thumb, 'thumb_1', -0.0025, 0.0193, 0, -0.2908)
  finger(knuckle, 'thumb_2', 0, 0.0458, 0, -1.5444)
  for (const digit of ['index', 'middle']) {
    const proximal = finger(
      palm,
      digit + '_0',
      0.1192,
      -0.0046,
      digit === 'index' ? 0.0285 : -0.0285,
      1.3051,
    )
    finger(proximal, digit + '_1', 0.0458, 0, 0, 1.3423)
  }
  parts.set('right_wrist_yaw_link', palm)
}

async function asset(part: 'g1' | 'g1-hands') {
  const [source, manifest] = await Promise.all([
    fetch('/embodiments/' + part + '.glb').then((r) => r.arrayBuffer()),
    fetch('/embodiments/' + part + '.json').then((r) => r.json() as Promise<G1Visual>),
  ])
  const visual = await loadG1Visual(new Uint8Array(source), manifest, part)
  return { visual, manifest }
}

export async function start() {
  const canvas = el<HTMLCanvasElement>('court')
  const format = el<HTMLSelectElement>('tt-format')
  const play = el<HTMLButtonElement>('play')
  const reset = el<HTMLButtonElement>('new-game')
  const replay = el<HTMLButtonElement>('match-replay')
  const trace = el<HTMLInputElement>('trace')
  const slow = el<HTMLInputElement>('slow')
  const status = el('match-state')
  const [body, hands] = await Promise.all([asset('g1'), asset('g1-hands')])
  const parts = playerLinks(body.visual, body.manifest)
  closeGrip(parts, hands.visual)
  const view = new Court(canvas, parts)
  canvas.dataset.physicsHz = String(1 / dt)
  canvas.dataset.players = '2'
  canvas.dataset.mappedBodies = String(2 * parts.size)
  const options = new URLSearchParams(location.search)
  if (options.get('drill') === 'rally') format.value = 'rally'
  function fresh() {
    const mode: Format = format.value === 'rally' ? 'rally' : (Number(format.value) as 1 | 3 | 5)
    const seed = options.has('seed') ? Number(options.get('seed')) : Math.floor(Math.random() * 2 ** 32)
    return new Match(mode, seed)
  }
  const playback = new PointPlayback()
  let game = fresh()
  let review: Rally | undefined
  let running = false
  let started = false
  let previous = 0
  let frame = 0
  let lag = 0

  function paint() {
    const shown = review ?? game.rally
    const { score } = game
    const { result, hits } = shown.ref
    const finished = game.winner !== null && !review
    const winner = result?.winner
    const point =
      winner === null
        ? result?.call
        : winner !== undefined
          ? names[winner] + ' · ' + result?.call
          : undefined
    const message = review
      ? running
        ? 'Replay'
        : 'Replay paused'
      : finished
        ? names[game.winner!] + ' wins'
        : !running && started
          ? 'Paused'
          : (point ?? (format.value === 'rally' ? 'One rally' : score.situation))
    const serve = names[shown.feed.server] + ' serves'
    display(status, message)
    display(
      el('tt-server'),
      result && !review ? (game.changedEnds ? 'Change ends' : hits + ' hits') : serve,
    )
    status.dataset.state = finished
      ? 'finished'
      : running
        ? review
          ? 'replay'
          : 'running'
        : started
          ? 'paused'
          : 'ready'
    canvas.dataset.time = shown.time.toFixed(3)
    canvas.dataset.hits = String(hits)
    canvas.dataset.server = String(shown.feed.server)
    canvas.dataset.left = String(shown.feed.left)
    display(el('blue-score'), String(score.points[0]))
    display(el('coral-score'), String(score.points[1]))
    const speed = hits ? ' · ' + (shown.speed * 3.6).toFixed(0) + ' km/h' : ''
    const title = result ? result.call : shown.label
    display(el('tt-readout'), title + ' · ' + hits + (hits === 1 ? ' hit' : ' hits') + speed)
    const history = score.history.map((pair) => pair.join('–')).join(', ')
    const games =
      score.bestOf > 1 ? 'Games · Blue ' + score.games[0] + ' – ' + score.games[1] + ' Coral' : ''
    const rules = 'First to 11, win by two. Service changes every two points until deuce.'
    const detail =
      format.value === 'rally' ? 'Watch a single point from the toss to the final bounce.' : rules
    display(el('tt-games'), [games, history || detail].filter(Boolean).join('   ·   '))
    display(play, running ? 'Pause' : finished || !started ? 'Play' : 'Resume')
    display(replay, review ? 'Exit replay' : '½× replay')
    replay.disabled = !game.last
    format.disabled = running || !!review
    slow.disabled = !!review
    const pose = playback.sample(shown, lag / dt)
    canvas.dataset.displayTime = pose.time.toFixed(6)
    view.render(pose, trace.checked)
  }

  function tick(now: number) {
    lag += Math.max(0, Math.min(0.125, (now - previous) / 1000)) * (review || slow.checked ? 0.5 : 1)
    previous = now
    while (lag >= dt) {
      lag -= dt
      if (lag < dt) playback.remember(review ?? game.rally)
      if (review) {
        review.step()
        if (review.ref.result) {
          toggleReplay()
          return
        }
      } else {
        game.step()
        if (game.winner !== null) {
          running = false
          break
        }
      }
    }
    paint()
    if (running) frame = requestAnimationFrame(tick)
  }

  function begin() {
    lag = 0
    previous = performance.now()
    frame = requestAnimationFrame(tick)
  }

  function restart() {
    cancelAnimationFrame(frame)
    review = undefined
    started = running = false
    game = fresh()
    paint()
  }

  function toggle() {
    if (!review && game.winner !== null) restart()
    cancelAnimationFrame(frame)
    running = !running
    started = true
    if (running) begin()
    paint()
  }

  function toggleReplay() {
    if (!game.last) return
    cancelAnimationFrame(frame)
    review = review ? undefined : new Rally(game.last)
    running = !!review
    if (running) begin()
    paint()
  }

  play.onclick = toggle
  reset.onclick = restart
  format.onchange = restart
  replay.onclick = toggleReplay
  trace.onchange = paint
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running) toggle()
  })
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && (e.target === document.body || e.target === canvas)) {
      e.preventDefault()
      toggle()
    }
  })
  play.disabled = reset.disabled = false
  mountCoach('table-tennis', {
    running: () => running,
    reviewing: () => !!review,
    call(command) {
      if (command.sport !== 'table-tennis') throw Error('Choose a table tennis play.')
      if (command.aim) {
        if (game.winner !== null) restart()
        if (format.value === 'rally' && started)
          throw Error('Finish this rally or reset before changing the return.')
        game.aimReturns(command.aim)
        const aim = { left: 'left', right: 'right', line: 'down the line', cross: 'cross court' }[
          command.aim
        ]
        return 'Aim ' + aim + (game.rally.time ? ' next rally.' : ' this rally.')
      }
      if (started && game.winner === null && format.value !== String(command.format))
        throw Error('Reset before changing the match format.')
      format.value = String(command.format)
      if (!started || game.winner !== null) restart()
      return format.selectedOptions[0].text + '.'
    },
  })
  paint()
}
