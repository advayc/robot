import './embodiment.css'
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import load from '@mujoco/mujoco'
import binary from '@mujoco/mujoco/mujoco.wasm?url'
import { Go2World, assetFingerprint, validateGo2Spec, type PoseTarget } from './go2'

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => element<HTMLButtonElement>('go2-' + id)
const canvas = element<HTMLCanvasElement>('go2-canvas')
const root = import.meta.env.BASE_URL + 'embodiments/go2'
const state = element('model-state')
type State = 'loading' | 'ready' | 'running' | 'paused' | 'done' | 'error'
const status = (tag: State, text: string) => {
  state.dataset.state = tag
  state.textContent = text
  const idle = tag === 'ready' || tag === 'done'
  button('stand').disabled = !idle
  button('crouch').disabled = !idle
  button('pause').disabled = tag !== 'running' && tag !== 'paused'
  button('pause').textContent = tag === 'paused' ? 'Resume' : 'Pause'
  button('reset').disabled = tag === 'loading'
}
async function bytes(path: string) {
  const reply = await fetch(path)
  if (!reply.ok) throw new Error('Could not load embodiment asset.')
  return new Uint8Array(await reply.arrayBuffer())
}
function error(e: unknown) {
  const notice = element('go2-error')
  notice.textContent = e instanceof Error ? e.message : String(e)
  notice.hidden = false
  status('error', 'Simulation stopped')
}
function clearError() {
  element('go2-error').hidden = true
}

class View {
  private renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(34, 1, 0.02, 30)
  private orbit: OrbitControls
  private links = new Map<number, T.Group>()
  private dirty = true
  private floor: T.Mesh
  private grid: T.GridHelper
  private light = new T.DirectionalLight(0xfff8ec, 2.6)
  constructor(
    private w: Go2World,
    model: T.Group,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.9
    const pmrem = new T.PMREMGenerator(this.renderer)
    const environment = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(environment, 0.04).texture
    this.scene.environmentIntensity = 0.6
    environment.dispose()
    pmrem.dispose()
    this.scene.add(new T.HemisphereLight(0xf3f6ff, 0xb7bdc7, 1.2))
    this.light.position.set(1.2, -1.4, 2.4)
    this.light.castShadow = true
    this.light.shadow.mapSize.set(1024, 1024)
    this.light.shadow.camera.left = -1.2
    this.light.shadow.camera.right = 1.2
    this.light.shadow.camera.top = 1.2
    this.light.shadow.camera.bottom = -1.2
    this.light.shadow.camera.near = 0.1
    this.light.shadow.camera.far = 5
    this.light.shadow.normalBias = 0.005
    this.scene.add(this.light, this.light.target)
    const back = new T.DirectionalLight(0xc6dfff, 1.1)
    back.position.set(-0.7, 1, 1.2)
    this.scene.add(back)
    this.floor = new T.Mesh(
      new T.PlaneGeometry(12, 12),
      new T.MeshStandardMaterial({ color: 0xe6ebef, roughness: 1 }),
    )
    this.floor.receiveShadow = true
    this.scene.add(this.floor)
    this.grid = new T.GridHelper(4, 40, 0x8995a5, 0xb9c2d0)
    this.grid.rotation.x = Math.PI / 2
    this.grid.position.z = 0.0006
    ;(this.grid.material as T.LineBasicMaterial).transparent = true
    ;(this.grid.material as T.LineBasicMaterial).opacity = 0.36
    this.scene.add(this.grid)

    const parts = new Map<string, T.Group>()
    model.traverse((node) => {
      if (!(node instanceof T.Mesh)) return
      const name = node.name.split('__')[0]
      if (!w.bodies.has(name)) throw new Error('Unexpected visual mesh body ' + name)
      if (!parts.has(name)) parts.set(name, new T.Group())
      const mesh = node.clone()
      mesh.castShadow = mesh.receiveShadow = true
      parts.get(name)!.add(mesh)
    })
    if (parts.size !== w.bodies.size)
      throw new Error('The visual asset is missing one or more physical links.')
    for (const [name, part] of parts) {
      this.links.set(w.bodies.get(name)!, part)
      this.scene.add(part)
    }
    canvas.dataset.mappedBodies = String(this.links.size)
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(1.18, -1.12, 0.77)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.target.set(0, 0, 0.2)
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.12
    this.orbit.minDistance = 0.55
    this.orbit.maxDistance = 3.4
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.04
    this.orbit.update()
    new ResizeObserver(() => this.resize()).observe(canvas)
    const matchTheme = () => {
      const dark = document.documentElement.dataset.theme === 'dark'
      this.scene.background = new T.Color(dark ? 0x25303b : 0xebeff2)
      ;(this.floor.material as T.MeshStandardMaterial).color.setHex(dark ? 0x26323e : 0xe6ebef)
      ;(this.grid.material as T.LineBasicMaterial).opacity = dark ? 0.22 : 0.36
      this.dirty = true
    }
    new MutationObserver(matchTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    matchTheme()
    this.resize()
  }
  private resize() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight
    if (!width || !height) return
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height, false)
    this.dirty = true
  }
  draw(force = false) {
    const cameraMoved = this.orbit.update()
    if (!force && !this.dirty && !cameraMoved) return
    this.dirty = false
    const p = this.w.d.xpos,
      q = this.w.d.xquat
    for (const [i, link] of this.links) {
      link.position.fromArray(p, 3 * i)
      link.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
    }
    this.renderer.render(this.scene, this.camera)
  }
}

async function main() {
  const engine = load({ locateFile: () => binary })
  const [mj, meta, xml, glb] = await Promise.all([
    engine,
    bytes(root + '.json'),
    bytes(root + '.xml'),
    bytes(root + '.glb'),
  ])
  const spec = validateGo2Spec(JSON.parse(new TextDecoder().decode(meta)))
  if (
    (await assetFingerprint(xml)) !== spec.xmlSha256 ||
    (await assetFingerprint(glb)) !== spec.glbSha256
  )
    throw new Error('Go2 asset checksum mismatch.')
  const model = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(new Uint8Array(glb).buffer, '')
  const world = new Go2World(mj, new TextDecoder().decode(xml), spec)
  const view = new View(world, model.scene)
  const rows = spec.actuatorNames.map((name) => {
    const row = document.createElement('tr')
    const label = document.createElement('th')
    label.scope = 'row'
    label.textContent = name
    const cells = Array.from({ length: 3 }, () => document.createElement('td'))
    row.append(label, ...cells)
    element('go2-joints').append(row)
    return cells
  })
  function measure() {
    const { z, tilt } = world.pose
    element('go2-height').textContent = z.toFixed(3) + ' m'
    element('go2-tilt').textContent = ((tilt * 180) / Math.PI).toFixed(1) + '°'
    element('go2-feet').textContent = world.footContacts + ' / 4'
    element('go2-time').textContent = world.time.toFixed(2) + ' s'
    element('go2-torque').textContent =
      Math.max(...Array.from(world.d.ctrl as Float64Array, Math.abs)).toFixed(2) + ' N·m'
    const joints = world.joints
    for (let i = 0; i < rows.length; i++) {
      rows[i][0].textContent = joints[i].toFixed(3)
      rows[i][1].textContent = world.targets[i].toFixed(3)
      rows[i][2].textContent = world.d.ctrl[i].toFixed(2)
    }
  }
  let movement: Generator<void, void, unknown> | undefined
  let action: PoseTarget = 'stand'
  let paused = false
  let last = performance.now()
  let remainder = 0
  function start(target: PoseTarget) {
    if (movement) return
    action = target
    clearError()
    movement = world.move(target)
    paused = false
    remainder = 0
    last = performance.now()
    status('running', target === 'stand' ? 'Standing…' : 'Crouching…')
  }
  button('stand').onclick = () => start('stand')
  button('crouch').onclick = () => start('crouch')
  button('pause').onclick = () => {
    if (!movement) return
    paused = !paused
    last = performance.now()
    status(
      paused ? 'paused' : 'running',
      paused ? 'Paused' : action === 'stand' ? 'Standing…' : 'Crouching…',
    )
  }
  button('reset').onclick = () => {
    movement = undefined
    paused = false
    remainder = 0
    try {
      world.reset()
      measure()
      view.draw(true)
      clearError()
      status('ready', 'Ready · standing')
    } catch (e) {
      error(e)
    }
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    movement = undefined
    error(new Error('WebGL context lost. Reload this lab.'))
  })
  status('ready', 'Ready · standing')
  measure()
  view.draw()
  let measuredAt = 0
  function frame(now: number) {
    const elapsed = Math.min(0.12, Math.max(0, (now - last) / 1000))
    last = now
    let advanced = false
    if (movement && !paused) {
      remainder += elapsed
      try {
        while (remainder >= world.dt) {
          const next = movement.next()
          if (next.done) {
            movement = undefined
            status('done', action === 'stand' ? 'Stand complete' : 'Crouch complete')
            measure()
            break
          }
          remainder -= world.dt
          advanced = true
        }
      } catch (e) {
        movement = undefined
        error(e)
      }
    }
    if (advanced && now - measuredAt > 75) {
      measure()
      measuredAt = now
    }
    view.draw(advanced)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
main().catch(error)
