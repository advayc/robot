import { MathUtils, Vector3, type PerspectiveCamera } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

type Frame = {
  center: Vector3
  width: number
  depth: number
  height: number
  eye?: Vector3
  penaltySpot?: number
  diamond?: boolean
}
type Mode = 'Wide' | 'Court' | 'Orbit' | 'Follow' | 'Overhead' | 'Pitcher' | 'Hitter'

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
  private shotProgress = 0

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
    const modes: Mode[] = frame.diamond
      ? ['Pitcher', 'Hitter', 'Wide', 'Follow']
      : ['Court', 'Orbit', 'Follow', 'Overhead']
    if (frame.diamond) this.mode = 'Hitter'
    for (const name of modes) {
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
    else if (this.mode === 'Follow') back.set(-0.52, -1, 0.47)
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
    if (this.mode === 'Pitcher' || this.mode === 'Hitter') {
      const mound = this.mode === 'Pitcher'
      // Look down the pitch line, offset just enough to see the release
      // past the near player's shoulder. Fit both feet and the raised bat.
      target.set(mound ? -17.4 : -0.32, mound ? 0 : -0.51, 1.19)
      const scale = Math.max(1, 1.11 / this.aspect)
      this.camera.position
        .set(mound ? -4.6 : 4.4, mound ? -2.15 : 1.83, 1.02)
        .multiplyScalar(scale)
        .add(target)
      this.orbit.update()
      return
    }
    this.focus.copy(this.frame.center)
    if (this.mode === 'Follow' && this.frame.penaltySpot !== undefined) {
      // Start wide behind the run-up. Ease into the goal mouth with the
      // shot, then hold on the keeper even when the ball rebounds.
      const spot = this.frame.penaltySpot
      const progress = MathUtils.smoothstep(ball.x, spot, 0)
      this.shotProgress = dt > 0 ? Math.max(progress, this.shotProgress) : progress
      const zoom = this.shotProgress
      const width = Math.max(1, 1.48 / this.camera.aspect)
      this.focus.set(
        spot * 0.76 * (1 - zoom),
        0.94 * (1 - zoom) + zoom * MathUtils.clamp(ball.y * 0.56, -2.25, 2.25),
        1.03 + zoom * MathUtils.clamp(0.1 * (ball.z - 1), -0.1, 0.21),
      )
      const ease = dt > 0 ? 1 - Math.exp(-13 * dt) : 1
      target.lerp(this.focus, ease)
      this.focus.set(
        spot * (1 - zoom) - (8.45 - 1.05 * zoom) * width,
        -2.82 + 2.74 * zoom ** 5,
        2.64 - 1.01 * zoom ** 5,
      )
      this.camera.position.lerp(this.focus, ease)
      this.orbit.update()
      return
    }
    if (this.mode === 'Follow') {
      this.focus.lerp(ball, 0.86)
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
