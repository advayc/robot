// This module is bundled only by the offline recorder.
import { CatmullRomCurve3, Vector3 } from 'three'
import { HalfCourt, dt } from '../src/arena/half-court/game'
import { loadG1Visual } from '../src/arena/humanoid/gym'
import { CourtView } from '../src/arena/half-court/view'
import { SideOnBadmintonView } from '../src/arena/side-on-badminton/renderer'

const canvas = document.querySelector('canvas')
const curve = (points) => new CatmullRomCurve3(points.map((p) => new Vector3(...p)))
let view, game, eye, aim, shot

// CourtView advances the gait, ball spin and net before calling draw().
// Keep that history identical for sparsely sampled boards and the master.
class FilmCourt extends CourtView {
  draw() {}
  expose() {
    super.draw()
  }
}

window.setup = async (meta) => {
  if (meta) {
    view = await SideOnBadmintonView.create(canvas, meta)
    view.setTrail(false)
  } else {
    const [bytes, spec] = await Promise.all([
      fetch('/embodiments/g1.glb').then((r) => r.arrayBuffer()),
      fetch('/embodiments/g1.json').then((r) => r.json()),
    ])
    const visual = await loadG1Visual(new Uint8Array(bytes), spec)
    game = new HalfCourt()
    view = new FilmCourt(canvas, visual, spec, game)
    view.setCamera('Orbit')
  }
  const gl = canvas.getContext('webgl2')
  return [canvas.width, canvas.height, gl.getParameter(gl.SAMPLES)]
}
function possession(s) {
  const court = new HalfCourt(s.seed)
  court.next = s.call ?? null
  return court
}

// Scout the live game, including events between consecutive 60 Hz frames.
window.scout = (s) => {
  const g = possession(s)
  const cues = []
  const mark = (event) => cues.push({ time: Math.round(g.clock / dt) * dt, event })
  while (g.clock < s.to - dt / 2) {
    if (g.phase === 'final') throw Error(s.id + ' extends beyond the end of the game')
    const { phase, blocked } = g
    const { rimHit, boardHit } = g.ball
    const shooter = g.shooter
    const jumping = shooter.jump > 0
    g.step()
    if (phase !== g.phase && g.phase === 'swing') mark(g.passes ? 'kick-out' : 'wing pass')
    if (phase === 'swing' && g.phase === 'drive') mark('catch')
    if (phase === 'rebound' && g.phase === 'drive') mark(g.handler.jump > 0 ? 'air rebound' : 'rebound')
    if (g.shotAt === g.clock) mark(g.play)
    if (!blocked && g.blocked) mark('block')
    if (!boardHit && g.ball.boardHit) mark('glass')
    if (!rimHit && g.ball.rimHit) mark('rim')
    if (g.clock === g.madeAt) mark('made ' + g.points)
    if (jumping && !shooter.jump) mark('landing')
  }
  return cues
}

window.cut = (s) => {
  if (game && (!shot || shot.call !== s.call || shot.seed !== s.seed || game.clock >= s.from - dt / 2))
    game = possession(s)
  shot = s
  eye = curve(s.eye)
  aim = curve(s.aim)
}

function aimLens(u) {
  const lens = view.camera
  lens.fov = shot.fov
  lens.updateProjectionMatrix()
  eye.getPoint(u, lens.position)
  aim.getPoint(u, view.orbit.target)
  if (shot.camera === 'orange' || shot.camera === 'player') {
    const { x, y } = (shot.camera === 'orange' ? view.awayPelvis : view.pelvis).position
    lens.position.x += x
    lens.position.y += y
    view.orbit.target.x += x
    view.orbit.target.y += y
  }
  if (game) lens.lookAt(view.orbit.target)
}

window.take = ({ time, u, frame, end, mix, passed, first }) => {
  if (game) {
    const tick = Math.round(time / dt)
    if (Math.abs(tick * dt - time) > 1e-7) throw Error('Cut is off the basketball physics clock')
    if (game.clock === 0) view.render(game, false, true)
    while (Math.round(game.clock / dt) < tick) {
      if (game.phase === 'final') throw Error('Game finished before ' + shot.id)
      game.step()
      view.render(game, false)
    }
    aimLens(u)
    view.expose()
  } else {
    view.update(frame, end, mix, passed)
    if (first) view.setCamera(shot.camera, false)
    aimLens(u)
    view.render(1000 * time)
  }
  return canvas.toDataURL('image/jpeg', 0.985).split(',')[1]
}
