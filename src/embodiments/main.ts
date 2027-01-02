import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { floor, contact } from '../scene/floor'
import { dampedOrbit } from '../scene/orbit'
import { Go2World, assetFingerprint, validateGo2Spec, type PoseTarget } from './go2'
import { G1World, validateG1Spec } from './g1'
import {
  validateG1StepPlan,
  validateG1TwoStepPlan,
  type G1StepPlan,
  type G1TwoStepPlan,
  type SwingSide,
} from './g1-step'

export type PoseKind = 'go2' | 'g1'
type PoseWorld = Go2World | G1World
type State = 'loading' | 'ready' | 'running' | 'paused' | 'done' | 'error'
function poseUI(kind: PoseKind) {
  const element = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(kind + '-' + id) as T
  const button = (id: string) => element<HTMLButtonElement>(id)
  const status = (tag: State, text: string) => {
    const state = document.getElementById(kind === 'go2' ? 'model-state' : 'g1-state')!
    state.dataset.state = tag
    state.textContent = text
    const idle = tag === 'ready' || tag === 'done'
    button('stand').disabled = !idle
    button('crouch').disabled = !idle
    button('pause').disabled = tag !== 'running' && tag !== 'paused'
    button('pause').textContent = tag === 'paused' ? 'Resume' : 'Pause'
    button('reset').disabled = tag === 'loading'
  }
  const showError = (e: unknown) => {
    const notice = element('error')
    notice.textContent = e instanceof Error ? e.message : String(e)
    notice.hidden = false
    status('error', 'Simulation stopped')
  }
  const clearError = () => {
    element('error').hidden = true
  }
  return { element, button, status, showError, clearError }
}
async function bytes(path: string) {
  const reply = await fetch(path)
  if (!reply.ok) throw new Error('Could not load embodiment asset.')
  return new Uint8Array(await reply.arrayBuffer())
}
export function showGo2Error(e: unknown) {
  poseUI('go2').showError(e)
}

class View {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(31, 1, 0.02, 30)
  private orbit: OrbitControls
  private updateOrbit: ReturnType<typeof dampedOrbit>
  private eye = new T.Vector3()
  private size = new T.Vector2()
  private links = new Map<number, T.Group>()
  private dirty = true
  private floor: ReturnType<typeof floor>
  private footShadows: { id: number; mesh: ReturnType<typeof contact> }[] = []
  private baseShadow: ReturnType<typeof contact>
  private light = new T.DirectionalLight(0xfff7ec, 2.5)
  private defaultDistance: number
  private humanoid: boolean
  private framing = true
  constructor(
    private w: PoseWorld,
    model: T.Group,
    private canvas: HTMLCanvasElement,
    private requestFrame: () => void,
  ) {
    this.humanoid = w instanceof G1World
    this.defaultDistance = this.humanoid ? 2.85 : 1.28
    this.floor = this.humanoid ? floor(0.84, 0.1) : floor(0.52, 0.1)
    this.baseShadow = this.humanoid ? contact(0.5, 0.4, 0.15) : contact(0.87, 0.46, 0.23)
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.82
    const pmrem = new T.PMREMGenerator(this.renderer)
    const environment = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(environment, 0.04).texture
    this.scene.environmentIntensity = 0.5
    environment.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xf4f5f7, 0xb9c1cb, 0.58))
    if (this.humanoid) {
      this.light.position.set(1.4, -2, 3.6)
      this.light.target.position.z = 0.64
    } else this.light.position.set(0.8, -1.6, 1.7)
    this.light.castShadow = true
    this.light.shadow.mapSize.set(1024, 1024)
    this.light.shadow.camera.left = this.humanoid ? -1.28 : -0.72
    this.light.shadow.camera.right = this.humanoid ? 1.28 : 0.72
    this.light.shadow.camera.top = this.humanoid ? 1.28 : 0.72
    this.light.shadow.camera.bottom = this.humanoid ? -1.28 : -0.72
    this.light.shadow.camera.near = 0.1
    this.light.shadow.camera.far = this.humanoid ? 7 : 5
    this.light.shadow.normalBias = 0.0015
    this.light.shadow.bias = -0.00014
    this.light.shadow.intensity = 0.93
    this.scene.add(this.light, this.light.target)
    const back = new T.DirectionalLight(0xd2e0f3, 1.05)
    back.position.set(-1.1, 1.2, 1.0)
    this.scene.add(back)
    this.scene.add(this.floor.group, this.baseShadow)
    this.baseShadow.position.z = 0.001
    for (const id of w.feet) {
      const mesh = this.humanoid ? contact(0.1, 0.075, 0.3) : contact(0.125, 0.105, 0.52)
      mesh.position.z = 0.002
      this.scene.add(mesh)
      this.footShadows.push({ id, mesh })
    }

    // Preserve every triangle from the pinned official Menagerie visual model.
    // Its four CAD material classes are rendered with distinct physical surface
    // responses, rather than one uniform shiny, blue-tinted finish.
    const materialSettings: Record<string, { color: number; metalness: number; roughness: number }> = this
      .humanoid
      ? {
          metal: { color: 0xb6babf, metalness: 0.55, roughness: 0.39 },
          black: { color: 0x26282a, metalness: 0.04, roughness: 0.6 },
        }
      : {
          gray: { color: 0x858b96, metalness: 0.1, roughness: 0.48 },
          metal: { color: 0xbec4ca, metalness: 0.72, roughness: 0.36 },
          black: { color: 0x1b1d20, metalness: 0.04, roughness: 0.63 },
          white: { color: 0xf1f1f0, metalness: 0.02, roughness: 0.5 },
        }
    const adjusted = new Set<T.Material>()
    let triangleCount = 0
    const parts = new Map<string, T.Group>()
    model.traverse((node) => {
      if (!(node instanceof T.Mesh)) return
      const name = node.name.split('__')[0]
      if (!w.bodies.has(name)) throw new Error('Unexpected visual mesh body ' + name)
      if (!parts.has(name)) parts.set(name, new T.Group())
      const mesh = node.clone()
      triangleCount += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (adjusted.has(material)) continue
        const setting = materialSettings[material.name]
        if (!(material instanceof T.MeshStandardMaterial) || !setting)
          throw new Error('Unexpected embodiment visual material ' + material.name)
        material.color.setHex(setting.color)
        material.metalness = setting.metalness
        material.roughness = setting.roughness
        adjusted.add(material)
      }
      mesh.castShadow = mesh.receiveShadow = true
      parts.get(name)!.add(mesh)
    })
    if (triangleCount !== w.spec.visualTriangles || adjusted.size !== (this.humanoid ? 2 : 4))
      throw new Error('The visual model does not match the complete official embodiment mesh.')
    canvas.dataset.visualTriangles = String(triangleCount)
    if (parts.size !== w.bodies.size)
      throw new Error('The visual asset is missing one or more physical links.')
    for (const [name, part] of parts) {
      this.links.set(w.bodies.get(name)!, part)
      this.scene.add(part)
    }
    canvas.dataset.mappedBodies = String(this.links.size)
    this.camera.up.set(0, 0, 1)
    if (this.humanoid) this.camera.position.set(2.1, -1.65, 1.15)
    else this.camera.position.set(0.78, -1.0, 0.51)
    this.orbit = new OrbitControls(this.camera, canvas)
    if (this.humanoid) this.orbit.target.set(0, 0, 0.66)
    else this.orbit.target.set(0.018, 0, 0.145)
    this.updateOrbit = dampedOrbit(this.orbit, () => {
      // A second drag can start before the next frame clears the first one's tilt.
      if (this.orbit.getPolarAngle() === this.orbit.maxPolarAngle) this.updateOrbit()
      requestFrame()
    })
    this.orbit.minDistance = this.humanoid ? 1.15 : 0.55
    this.orbit.maxDistance = this.humanoid ? 5.1 : 3.4
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.04
    this.orbit.enablePan = true
    this.orbit.addEventListener('start', () => (this.framing = false))
    this.orbit.addEventListener('change', () => this.invalidate())
    this.orbit.rotateSpeed = 0.75
    this.orbit.update()
    new ResizeObserver(() => this.resize()).observe(canvas)
    const matchTheme = () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      this.scene.background = new T.Color(dark ? 0x1c2530 : this.humanoid ? 0xecf0f3 : 0xe0e5ec)
      this.floor.setDark(dark)
      this.baseShadow.material.uniforms.dark.value = +dark
      for (const foot of this.footShadows) foot.mesh.material.uniforms.dark.value = +dark
      this.invalidate()
    }
    new MutationObserver(matchTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    matchTheme()
  }
  invalidate() {
    this.dirty = true
    this.requestFrame()
  }
  resetCamera() {
    this.framing = true
    if (this.humanoid) this.orbit.target.set(0, 0, 0.66)
    else this.orbit.target.set(0.018, 0, 0.145)
    const distance =
      this.defaultDistance *
      Math.max(1, 1.2 / this.camera.aspect) *
      (this.humanoid && this.canvas.clientWidth < 600 ? 1.12 : 1)
    this.camera.position
      .set(this.humanoid ? 0.86 : 0.67, this.humanoid ? -0.85 : -1, this.humanoid ? 0.15 : 0.35)
      .normalize()
      .multiplyScalar(distance)
      .add(this.orbit.target)
    // Reset also clears any pending pan and rotation from the previous view.
    this.orbit.saveState()
    this.orbit.reset()
  }
  setGrid(visible: boolean) {
    this.floor.uniforms.grid.value = +visible
    this.invalidate()
  }
  resize() {
    const width = this.canvas.clientWidth,
      height = this.canvas.clientHeight
    if (!width || !height || (width === this.size.x && height === this.size.y)) return
    this.size.set(width, height)
    const previous = this.camera.aspect
    this.camera.aspect = width / height
    if (this.framing && Math.abs(previous - this.camera.aspect) > 0.02) this.resetCamera()
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
    this.invalidate()
  }
  draw(advanced: boolean) {
    // At a zoom limit OrbitControls can report a change on every update
    // from rounding alone. Only real camera movement needs another frame.
    this.eye.copy(this.camera.position)
    const moving = this.updateOrbit(this.eye) && this.eye.distanceToSquared(this.camera.position) > 1e-24
    if (advanced || this.dirty) this.render()
    return moving
  }
  private render() {
    this.dirty = false
    const p = this.w.d.xpos,
      q = this.w.d.xquat
    for (const [i, link] of this.links) {
      link.position.fromArray(p, 3 * i)
      link.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
    }
    const { x, y, z } = this.w.pose
    const [qw, qx, qy, qz] = (this.w.d.qpos as Float64Array).slice(3, 7)
    this.baseShadow.position.set(x, y, 0.001)
    this.baseShadow.rotation.z = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz))
    this.baseShadow.material.uniforms.opacity.value = this.humanoid
      ? 0.14
      : 0.2 + 0.12 * Math.max(0, 1 - z / 0.28)
    const centers = this.w.d.geom_xpos
    for (const { id, mesh } of this.footShadows) {
      mesh.position.set(centers[id * 3], centers[id * 3 + 1], 0.002)
      // Contact fades with the physical foot height, never a painted pose.
      mesh.material.uniforms.opacity.value =
        (this.humanoid ? 0.35 : 0.6) *
        Math.exp(-Math.max(0, centers[id * 3 + 2] - (this.humanoid ? 0.005 : 0.022)) * 24)
    }
    this.renderer.render(this.scene, this.camera)
  }
}

export interface PoseSession {
  activate(): void
  suspend(): void
}

export async function mountPoseLab(kind: PoseKind): Promise<PoseSession> {
  const ui = poseUI(kind)
  const { element, button, clearError } = ui
  let stepPlan: G1StepPlan | undefined
  let chainPlan: G1TwoStepPlan | undefined
  let stepHome = false
  let stepUsed = false
  function stepControls(tag: State) {
    if (kind !== 'g1') return
    button('step').disabled = !stepPlan || !stepHome || tag !== 'ready'
    button('step-twice').disabled = !chainPlan || button('step').disabled
    element<HTMLSelectElement>('step-side').disabled = button('step').disabled
    if (stepUsed) {
      button('stand').disabled = true
      button('crouch').disabled = true
    }
  }
  function status(tag: State, text: string) {
    ui.status(tag, text)
    stepControls(tag)
  }
  function showError(e: unknown) {
    stepHome = false
    ui.showError(e)
    stepControls('error')
  }
  const root = import.meta.env.BASE_URL + 'embodiments/' + kind
  const canvas = element<HTMLCanvasElement>('canvas')
  status('loading', 'Loading model…')
  clearError()
  const engine = load({ locateFile: () => binary })
  const [mj, meta, xml, glb] = await Promise.all([
    engine,
    bytes(root + '.json'),
    bytes(root + '.xml'),
    bytes(root + '.glb'),
  ])
  const raw = JSON.parse(new TextDecoder().decode(meta))
  const spec = kind === 'go2' ? validateGo2Spec(raw) : validateG1Spec(raw)
  if (
    (await assetFingerprint(xml)) !== spec.xmlSha256 ||
    (await assetFingerprint(glb)) !== spec.glbSha256
  )
    throw new Error('Embodiment asset checksum mismatch.')
  const model = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(new Uint8Array(glb).buffer, '')
  const world =
    spec.id === 'go2'
      ? new Go2World(mj, new TextDecoder().decode(xml), spec)
      : new G1World(mj, new TextDecoder().decode(xml), spec)
  if (world instanceof G1World && world.spec.scriptedStepSha256) {
    try {
      const script = await bytes(root + '-forward-step.json')
      if ((await assetFingerprint(script)) !== world.spec.scriptedStepSha256)
        throw new Error('Script checksum does not match this G1 model.')
      stepPlan = validateG1StepPlan(JSON.parse(new TextDecoder().decode(script)), world.spec)
      stepHome = true
    } catch {
      // The original stand/squat lab remains usable if the optional exact
      // scripted trajectory could not be loaded or verified.
      stepPlan = undefined
      stepHome = false
    }
  }
  if (world instanceof G1World && stepPlan && world.spec.scriptedChainSha256) {
    try {
      const chain = await bytes(root + '-two-step.json')
      if ((await assetFingerprint(chain)) !== world.spec.scriptedChainSha256)
        throw new Error('Two-step checksum mismatch.')
      chainPlan = validateG1TwoStepPlan(JSON.parse(new TextDecoder().decode(chain)), world.spec, stepPlan)
    } catch {
      // A missing or incompatible chain never blocks the independent single step.
      chainPlan = undefined
    }
  }
  let active = false
  let animation: number | undefined
  function requestFrame() {
    if (active && !document.hidden && animation === undefined) animation = requestAnimationFrame(frame)
  }
  function cancelFrame() {
    if (animation !== undefined) cancelAnimationFrame(animation)
    animation = undefined
  }
  let view: View
  try {
    view = new View(world, model.scene, canvas, requestFrame)
  } catch (e) {
    world.dispose()
    throw e
  }
  const cameraButton = document.querySelector<HTMLButtonElement>('#' + kind + '-camera')
  if (cameraButton) cameraButton.onclick = () => view.resetCamera()
  const gridButton = document.querySelector<HTMLButtonElement>('#' + kind + '-grid')
  if (gridButton)
    gridButton.onclick = () => {
      const visible = gridButton.getAttribute('aria-pressed') !== 'true'
      gridButton.setAttribute('aria-pressed', String(visible))
      view.setGrid(visible)
    }
  element('joints').replaceChildren()
  const rows = spec.actuatorNames.map((name) => {
    const row = document.createElement('tr')
    const label = document.createElement('th')
    label.scope = 'row'
    label.textContent = world instanceof G1World ? name.replace(/_joint$/, '') : name
    if (world instanceof G1World) label.title = name
    const cells = Array.from({ length: 3 }, () => document.createElement('td'))
    row.append(label, ...cells)
    element('joints').append(row)
    return cells
  })
  function measure() {
    const { z, tilt } = world.pose
    element('height').textContent = z.toFixed(3) + ' m'
    element('tilt').textContent = ((tilt * 180) / Math.PI).toFixed(1) + '°'
    element('feet').textContent = world.footContacts + (kind === 'g1' ? ' / 2' : ' / 4')
    if (world instanceof G1World) {
      element('pads').textContent = world.padContacts + ' / 8'
      const t = world.stepTelemetry
      element('step-info').textContent = t
        ? (t.stepCount === 2 ? 'Step ' + t.stepIndex + '/2 · ' : '') +
          t.stage.replaceAll('-', ' ') +
          ' · foot ' +
          (100 * t.footAdvance).toFixed(1) +
          ' cm · clearance ' +
          (100 * t.swingClearance).toFixed(1) +
          (t.stepCount === 2 ? ' cm · total pelvis ' : ' cm · pelvis ') +
          (100 * t.totalRootAdvance).toFixed(1) +
          ' cm'
        : stepPlan
          ? stepHome
            ? chainPlan
              ? 'Verified from reset · one or two steps'
              : 'Verified from reset · one step'
            : 'Reset before a scripted step'
          : 'Step plan unavailable for this model'
    }
    element('time').textContent = world.time.toFixed(2) + ' s'
    const forces = world instanceof G1World ? world.d.actuator_force : world.d.ctrl
    element('torque').textContent =
      Math.max(...Array.from(forces as Float64Array, Math.abs)).toFixed(2) + ' N·m'
    const joints = world.joints
    for (let i = 0; i < rows.length; i++) {
      rows[i][0].textContent = joints[i].toFixed(3)
      rows[i][1].textContent = world.targets[i].toFixed(3)
      rows[i][2].textContent = forces[i].toFixed(2)
    }
  }
  let movement: Generator<void, void, unknown> | undefined
  let action: PoseTarget | 'scripted-step' | 'scripted-two-step' = 'stand'
  let paused = false
  let last = 0
  let remainder = 0
  function motionLabel() {
    return action === 'scripted-two-step'
      ? 'Stepping twice…'
      : action === 'scripted-step'
        ? 'Stepping…'
        : action === 'stand'
          ? 'Standing…'
          : kind === 'g1'
            ? 'Squatting…'
            : 'Crouching…'
  }
  function resume() {
    paused = false
    last = performance.now()
    status('running', motionLabel())
    requestFrame()
  }
  function start(target: PoseTarget) {
    if (movement || !active || stepUsed) return
    stepHome = false
    action = target
    clearError()
    movement = world.move(target)
    remainder = 0
    resume()
  }
  button('stand').onclick = () => start('stand')
  button('crouch').onclick = () => start('crouch')
  if (world instanceof G1World) {
    const startScripted = (count: 1 | 2) => {
      if (!active || movement || !stepPlan || !stepHome || stepUsed || (count === 2 && !chainPlan)) return
      const side = element<HTMLSelectElement>('step-side').value as SwingSide
      action = count === 2 ? 'scripted-two-step' : 'scripted-step'
      stepHome = false
      stepUsed = true
      clearError()
      movement =
        count === 2
          ? world.scriptedTwoSteps(stepPlan, chainPlan!, side)
          : world.scriptedStep(stepPlan, side)
      remainder = 0
      resume()
    }
    button('step').onclick = () => startScripted(1)
    button('step-twice').onclick = () => startScripted(2)
  }
  function togglePause() {
    if (!movement) return
    if (paused) return resume()
    paused = true
    measure()
    status('paused', 'Paused')
  }
  button('pause').onclick = togglePause
  document.addEventListener('visibilitychange', () => {
    if (!active) return
    if (!document.hidden) return view.invalidate()
    if (movement && !paused) togglePause()
    cancelFrame()
  })
  function reset() {
    movement = undefined
    paused = false
    remainder = 0
    try {
      world.reset()
      stepUsed = false
      stepHome = !!stepPlan
      measure()
      view.invalidate()
      clearError()
      status('ready', 'Ready · standing')
    } catch (e) {
      showError(e)
    }
  }
  button('reset').onclick = reset
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    movement = undefined
    showError(new Error('WebGL context lost. Reload this lab.'))
  })
  status('ready', 'Ready · standing')
  measure()
  let measuredAt = 0
  function advance(elapsed: number) {
    let advanced = false
    if (movement && !paused) {
      remainder += elapsed
      try {
        while (remainder >= world.dt) {
          const next = movement.next()
          if (next.done) {
            movement = undefined
            status(
              'done',
              action === 'scripted-two-step'
                ? '2 steps complete'
                : action === 'scripted-step'
                  ? 'Step complete'
                  : action === 'stand'
                    ? 'Stand complete'
                    : kind === 'g1'
                      ? 'Squat complete'
                      : 'Crouch complete',
            )
            measure()
            if (action === 'scripted-step' || action === 'scripted-two-step')
              element('step-info').textContent += ' · reset before repeat'
            break
          }
          remainder -= world.dt
          advanced = true
        }
      } catch (e) {
        movement = undefined
        showError(e)
      }
    }
    return advanced
  }
  function frame(now: number) {
    if (!active || document.hidden) return cancelFrame()
    const elapsed = Math.min(0.12, Math.max(0, (now - last) / 1000))
    last = now
    const advanced = advance(elapsed)
    if (advanced && movement && now - measuredAt > 75) {
      measure()
      measuredAt = now
    }
    // The current frame handles synchronous orbit changes raised during draw.
    const moving = view.draw(advanced)
    animation = undefined
    if (moving || (movement && !paused)) requestFrame()
  }
  return {
    activate() {
      if (active) return
      active = true
      view.resize()
      view.resetCamera()
    },
    suspend() {
      active = false
      cancelFrame()
      // Return to a verified upright home state when leaving this embodiment.
      // No detached motion continues in the hidden simulator.
      movement = undefined
      paused = false
      remainder = 0
      try {
        world.reset()
        stepUsed = false
        stepHome = !!stepPlan
        measure()
        clearError()
        status('ready', 'Ready · standing')
      } catch (e) {
        showError(e)
      }
    },
  }
}
