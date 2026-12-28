import { MathUtils, Vector3, type PerspectiveCamera } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

type Frame = {
  center: Vector3
  width: number
  depth: number
  height: number
  eye?: Vector3
  followEye?: Vector3
}
type Mode = 'Court' | 'Orbit' | 'Follow' | 'Overhead'

// Manual camera input must also retire the previous preset in the toolbar.
// Otherwise a frozen follow camera still looks as if it is tracking the play.
export function selectCamera(canvas: HTMLCanvasElement, name: string) {
  canvas.dataset.camera = name.toLowerCase()
  // The offline film renderer mounts the canvas without the page controls.
  const view = canvas.closest('.gym-view')
  if (!view) return
  for (const button of view.querySelectorAll('.gym-camera button'))
    button.setAttribute('aria-pressed', String(button.textContent === name))
}

export class MatchCamera {
  private orbit: OrbitControls
  private mode: Mode = 'Court'
  private ball = new Vector3()
  private direction = new Vector3()
  private focus = new Vector3()
  private distance = 1
  private aspect = 0

  constructor(
    private camera: PerspectiveCamera,
    canvas: HTMLCanvasElement,
    private redraw: () => void,
    private frame: Frame,
  ) {
    camera.up.set(0, 0, 1)
    const controls = (this.orbit = new OrbitControls(camera, canvas))
    controls.minDistance = 0.35
    controls.maxDistance = Math.max(24, frame.width * 5)
    controls.maxPolarAngle = Math.PI * 0.493
    controls.target.copy(frame.center)
    const bar = canvas.closest('.gym-view')!.querySelector<HTMLElement>('[data-match-camera]')!
    bar.classList.add('gym-camera')
    bar.setAttribute('role', 'group')
    bar.setAttribute('aria-label', 'Game camera')
    for (const name of ['Court', 'Orbit', 'Follow', 'Overhead'] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = name
      button.onclick = () => {
        this.mode = name
        selectCamera(canvas, name)
        // When entering Orbit, keep the current vantage point as a starting point.
        if (name !== 'Orbit') this.update(this.ball, 0)
        this.redraw()
      }
      bar.append(button)
    }
    selectCamera(canvas, this.mode)
    controls.addEventListener('start', () => {
      this.mode = 'Orbit'
      selectCamera(canvas, this.mode)
    })
    controls.addEventListener('change', () => {
      if (this.mode === 'Orbit') this.redraw()
    })
  }

  // Fit all eight corners in camera space. On tall displays look down the
  // longer axis so the service line and the far end stay in the frame.
  private fit() {
    const { width, depth, height, eye } = this.frame
    const portrait = this.camera.aspect < 1.08
    this.aspect = this.camera.aspect
    const back = this.direction
    if (this.mode === 'Overhead') back.set(portrait ? -0.001 : 0, portrait ? 0 : -0.001, 1)
    else if (this.mode === 'Follow') back.copy(this.frame.followEye ?? new Vector3(-0.52, -1, 0.47))
    else if (portrait) back.set(-1, -0.09, 0.66)
    else if (eye) back.copy(eye)
    else back.set(-0.14, -1, 0.46)
    back.normalize()
    const right = new Vector3(-back.y, back.x, 0).normalize()
    const up = new Vector3().crossVectors(back, right)
    const tan = Math.tan(MathUtils.degToRad(this.camera.fov / 2))
    if (this.mode === 'Follow') {
      this.distance = (Math.max(height * 0.68, width * 0.16) / tan) * Math.max(1, 1 / this.aspect)
      return
    }
    let distance = 0
    for (const x of [-width / 2, width / 2])
      for (const y of [-depth / 2, depth / 2])
        for (const z of [0, height]) {
          const v = new Vector3(x, y, z - this.frame.center.z)
          const projected = Math.max(Math.abs(v.dot(right)) / this.aspect, Math.abs(v.dot(up)))
          distance = Math.max(distance, v.dot(back) + projected / tan)
        }
    this.distance = distance * 1.065
  }

  update(ball: Vector3, dt: number) {
    this.ball.copy(ball)
    if (this.mode === 'Orbit') return
    if (dt <= 0 || this.camera.aspect !== this.aspect) this.fit()
    const { target } = this.orbit
    this.focus.copy(this.frame.center)
    if (this.mode === 'Follow') {
      this.focus.lerp(ball, this.frame.followEye ? 0.71 : 0.86)
      this.focus.z = Math.max(0.85, this.focus.z)
      // Limit lag on quick changes of direction without amplifying bounce jitter.
      target.lerp(this.focus, dt > 0 ? 1 - Math.exp(-9 * dt) : 1)
      target
        .sub(ball)
        .clampLength(0, this.distance * 0.235)
        .add(ball)
    } else target.copy(this.focus)
    this.camera.position.copy(target).addScaledVector(this.direction, this.distance)
    this.orbit.update()
  }
}
