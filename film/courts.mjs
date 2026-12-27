// This module is bundled only by the offline recorder.
import { CatmullRomCurve3, Vector3 } from 'three'
import { HalfCourt, dt } from '../src/arena/half-court/game'
import { loadG1Visual } from '../src/arena/humanoid/gym'
import { CourtView } from '../src/arena/half-court/view'
import { SideOnBadmintonView } from '../src/arena/side-on-badminton/renderer'

const canvas = document.querySelector('canvas')
const curve = (points) => new CatmullRomCurve3(points.map((p) => new Vector3(...p)))
let view, game, eye, aim, shot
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
    view = new CourtView(canvas, visual, spec, game)
    view.auto = false
  }
  const gl = canvas.getContext('webgl2')
  return [canvas.width, canvas.height, gl.getParameter(gl.SAMPLES)]
}
window.cut = (s) => {
  if (game && (!shot || shot.call !== s.call || game.clock > s.from + dt)) {
    game = new HalfCourt()
    game.next = s.call ?? null
  }
  shot = s
  if (s.eye) {
    eye = curve(s.eye)
    aim = curve(s.aim)
  }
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
  else view.orbit.update()
}
window.take = ({ time, u, frame, first }) => {
  if (game) {
    // Warm the planted feet and arm state before each cut, including preview frames.
    while (game.clock < time - dt / 2 && game.phase !== 'final') {
      game.step()
      if (game.clock > time - 1.2 && Math.round(game.clock / dt) % 2 === 0 && game.clock < time - dt / 2)
        for (const p of game.players) view.athletes[p.id].pose(p, game.clock)
    }
    aimLens(u)
    view.render(game, false, first)
  } else {
    view.update(frame)
    if (first) view.setCamera(shot.camera, false)
    if (shot.eye) aimLens(u)
    view.render(1000 * time)
  }
  return canvas.toDataURL('image/jpeg', 0.985).split(',')[1]
}
