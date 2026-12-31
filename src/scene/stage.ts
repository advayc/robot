import * as T from 'three'
import { Occlusion, solidLayer } from './occlusion'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { tcp } from '../sim/arms'
import { links, dispose } from './robots'
import { armMount } from './kits'
import { marker, block, contact, sensorLayer } from './floor'
import { studio } from './studio'
import { clamp, ease, wrap, type Robot, type World, type Point } from '../sim/physics'
import { cubeColors, halfSpan, layout, SIZE, type Color, type Crop } from '../model/types'

const view = {
  biped: {
    height: 0.108,
    dist: 0.823,
    angle: -0.56,
    pitch: 0.373,
    grid: 0.05,
    shadow: 0.44,
    room: 2.82,
    aspect: 1.1,
  },
  quad: {
    height: 0.058,
    dist: 0.643,
    angle: -0.896,
    pitch: 0.454,
    grid: 0.05,
    shadow: 0.5,
    room: 1.26,
    aspect: 1.26,
  },
  spot: {
    height: 0.29,
    dist: 2.49,
    angle: -0.922,
    pitch: 0.474,
    grid: 0.25,
    shadow: 2.1,
    room: 1.23,
    aspect: 1.27,
  },
  arms: {
    height: 0.345,
    dist: 2.79,
    angle: -0.29,
    pitch: 0.5,
    grid: 0.1,
    shadow: 1.55,
    room: 4.2,
    aspect: 1.19,
  },
}
export type View = 'orbit' | 'top' | 'follow'
type Pad = { color: Color; group: T.Group }
type Orbit = { distance: number; angle: number; pitch: number }
type Transition = {
  start: number
  duration: number
  from: Orbit
  to: Orbit
  oldTarget: T.Vector3
  target: T.Vector3
}
const zAxis = new T.Vector3(0, 0, 1)
const identity = new T.Quaternion()
const v = new T.Vector3()
const followOffset = Math.PI + 0.49

export class Stage {
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(27, 1, 0.004, 120)
  controls: OrbitControls
  sensor = new T.OrthographicCamera(-1, 1, 1, -1, 0.001, 30)
  target = new T.WebGLRenderTarget(SIZE, SIZE, { samples: 0, colorSpace: T.SRGBColorSpace })
  detail = true
  private ambient = new Occlusion()
  private ortho = new T.Vector3()
  private key = new T.DirectionalLight(0xfff8ee, 2.37)
  private root = new T.Group()
  private art = new T.Group()
  private workspace = new T.Group()
  private floor?: ReturnType<typeof studio>
  private bindings = new Map<number, T.Group>()
  private occlusion: {
    name: string
    mesh: ReturnType<typeof contact>
    offset: number
    opacity: number
  }[] = []
  private trail = new T.InstancedMesh(
    new T.CircleGeometry(1, 12),
    new T.MeshBasicMaterial({ color: 0x41516b, transparent: true, opacity: 0.63, depthWrite: false }),
    800,
  )
  private lastTrail = new T.Vector2()
  private move?: Transition
  private manualCamera = false
  private followAngle = 0
  private focus = new T.Vector3()
  private lastRender = 0
  private previousEye = new T.Vector3()
  private lastPosition = new T.Vector3()
  private world?: World
  private hovered = -1
  private pads: Pad[] = []
  private gridOn = true
  private dark = false
  private traceOn = true
  private needsRender = true
  view: View = 'orbit'
  lastFrame = new Uint8Array(SIZE * SIZE * 4)
  private detailFrame = new Uint8Array(SIZE * SIZE * 4)
  onInteract?: () => void
  onTargetsChanged?: () => void
  requestFrame?: () => void

  get dirty() {
    return this.needsRender
  }
  set dirty(value: boolean) {
    this.needsRender = value
    if (value) this.requestFrame?.()
  }

  constructor(canvas: HTMLCanvasElement) {
    const renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })
    this.renderer = renderer
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.toneMapping = T.NeutralToneMapping
    renderer.toneMappingExposure = 0.86
    this.scene.background = new T.Color(0xebeff2)
    const env = new RoomEnvironment()
    const pmrem = new T.PMREMGenerator(renderer)
    this.scene.environment = pmrem.fromScene(env, 0.04).texture
    this.scene.environmentIntensity = 0.37
    pmrem.dispose()
    env.dispose()
    const hemi = new T.HemisphereLight(0xe9f4ff, 0xe0e4e8, 0.61)
    hemi.position.set(0, 0, 5)
    const fill = new T.DirectionalLight(0xd4e6ff, 0.86)
    fill.position.set(-1, 2, 2)
    this.key.castShadow = true
    this.key.shadow.autoUpdate = false
    this.key.shadow.mapSize.set(2048, 2048)
    this.key.shadow.radius = 2.6
    this.key.shadow.bias = -0.00016
    this.key.shadow.intensity = 0.91
    for (const l of [this.key, hemi, fill]) l.layers.enable(sensorLayer)
    const rim = new T.DirectionalLight(0xe6f2ff, 1.65)
    rim.position.set(-2.1, -1.15, 1.15)
    this.scene.add(hemi, this.key, this.key.target, fill, rim, this.root)
    this.camera.up.copy(zAxis)
    this.camera.position.set(1, -1, 0.6)
    this.bindTargets(canvas)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.rotateSpeed = 0.72
    this.controls.zoomSpeed = 0.85
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04
    this.controls.minPolarAngle = 0.0001
    this.controls.screenSpacePanning = false
    this.controls.addEventListener('change', () => (this.dirty = true))
    this.controls.addEventListener('end', () => this.requestFrame?.())
    this.controls.addEventListener('start', () => {
      this.move = undefined
      this.manualCamera = true
      this.view = 'orbit'
      this.onInteract?.()
    })
    this.trail.frustumCulled = false
    this.trail.count = 0
    this.trail.renderOrder = 4
    this.root.add(this.trail)
    this.sensor.layers.set(sensorLayer)
    this.sensor.up.set(0, 1, 0)
    this.sensor.position.set(0, 0, 9)
    this.sensor.lookAt(this.ortho)
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    this.resize()
  }
  resize() {
    const c = this.renderer.domElement
    const width = c.clientWidth,
      height = c.clientHeight
    if (!width || !height) return
    const old = this.camera.aspect
    this.camera.aspect = width / height
    this.frameOrbit()
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.setSize(width, height, false)
    if (old !== this.camera.aspect && this.world && !this.manualCamera) this.setView(this.view, false)
    this.dirty = true
  }

  private frameOrbit() {
    // Move the optical center above the transport on narrow screens while
    // keeping the biped and the initial red destination at their full scale.
    const { clientWidth: width, clientHeight: height } = this.renderer.domElement
    const rise = clamp((488 - width) * 0.18, 0, 24)
    if (this.view === 'orbit' && this.world?.kind === 'biped' && width && height && rise) {
      this.camera.setViewOffset(width, height, 0, rise, width, height)
    } else {
      this.camera.clearViewOffset()
    }
  }

  async mount(w: World) {
    const model = await links(w)
    const old = this.world?.kind
    this.highlight(-1)
    this.root.remove(this.art, this.workspace)
    dispose(this.art, old === 'arms' || old === 'spot')
    dispose(this.workspace)
    this.art = new T.Group()
    this.workspace = new T.Group()
    this.root.add(this.art, this.workspace)
    this.bindings.clear()
    this.world = w
    this.hovered = -1
    const k = w.kind,
      r = halfSpan[k],
      info = view[k]
    for (const [name, object] of model) {
      object.traverse((obj) => {
        obj.layers.enable(solidLayer)
        if (!(obj instanceof T.Mesh)) return
        // Orient the room's ceiling softboxes to the robot's Z-up frame.
        obj.material.envMap = this.scene.environment
        obj.material.envMapRotation.x = Math.PI / 2
        obj.material.envMapIntensity = k === 'arms' || k === 'spot' ? 0.32 : 0.54
      })
      this.art.add(object)
      this.bindings.set(w.bodies.indexOf(name), object)
    }
    this.floor = studio(k === 'arms' ? r * 2.25 : r, info.grid, info.room, r)
    this.floor.uniforms.grid.value = +this.gridOn
    this.workspace.add(this.floor.group)
    this.pads = layout(k).map((p) => {
      const group = marker(p.color, k === 'arms' ? 0.051 : r * 0.097)
      group.position.set(p.x, p.y, 0)
      this.workspace.add(group)
      return { color: p.color, group }
    })
    if (k === 'arms') {
      const plate = armMount()
      for (const base of ['left_link0', 'right_link0']) {
        const i = w.bodies.indexOf(base)
        const mount = plate.clone()
        const q = w.d.xquat
        mount.position.fromArray(w.d.xpos, 3 * i)
        mount.quaternion.set(q[4 * i + 1], q[4 * i + 2], q[4 * i + 3], q[4 * i])
        mount.traverse((obj) => obj.layers.enable(solidLayer))
        this.workspace.add(mount)
      }
      for (const color of cubeColors) {
        const obj = new T.Group()
        obj.add(block(color))
        this.workspace.add(obj)
        this.bindings.set(w.bodies.indexOf(color), obj)
      }
    }
    this.shadows(k)
    this.setDark(this.dark)
    const light = this.key.shadow.camera,
      radius = info.shadow
    Object.assign(light, {
      left: -radius,
      right: radius,
      bottom: -radius,
      top: radius,
      near: 0.01,
      far: radius * 12,
    })
    light.updateProjectionMatrix()
    this.key.shadow.normalBias = radius * 0.00085
    Object.assign(this.sensor, { left: -r, right: r, bottom: -r, top: r })
    this.sensor.updateProjectionMatrix()
    this.controls.minDistance = info.dist * 0.29
    this.controls.maxDistance = info.dist * 9.4
    this.camera.near = info.dist * 0.012
    this.camera.far = info.dist * 85
    this.camera.updateProjectionMatrix()
    this.reset()
  }

  bindMap(canvas: HTMLCanvasElement) {
    this.bindTargets(canvas, true)
  }

  /** Drag a goal on the world plane. Steering only learns of the change
   * through the next frame of the overhead camera. */
  private bindTargets(canvas: HTMLCanvasElement, map = false) {
    const caster = new T.Raycaster(),
      mouse = new T.Vector2()
    const plane = new T.Plane(zAxis, 0)
    const point = new T.Vector3(),
      offset = new T.Vector3()
    let drag: Pad | undefined, pointer: number | undefined
    let moved = false
    const start = new T.Vector2()
    // A click anywhere on the map still toggles cameras. A completed drag
    // should move only the marker, leaving the current camera unchanged.
    if (map)
      canvas.addEventListener('click', (event) => {
        if (moved && event.detail) event.stopPropagation()
        moved = false
      })
    const intersect = (ev: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect()
      mouse.set(
        (2 * (ev.clientX - bounds.left)) / bounds.width - 1,
        1 - (2 * (ev.clientY - bounds.top)) / bounds.height,
      )
      if (map && this.world) {
        const span = halfSpan[this.world.kind]
        return point.set(mouse.x * span, mouse.y * span, 0)
      }
      caster.setFromCamera(mouse, this.camera)
      return caster.ray.intersectPlane(plane, point)
    }
    const hit = (ev: PointerEvent) => {
      if (!this.world || this.world.kind === 'arms' || !intersect(ev)) return
      const r = halfSpan[this.world.kind]
      const hitRadius = (map ? 0.16 : 0.107) * r
      return this.pads
        .filter(({ group }) => group.position.distanceTo(point) < hitRadius)
        .sort((a, b) => a.group.position.distanceTo(point) - b.group.position.distanceTo(point))[0]
    }
    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !ev.isPrimary || drag) return
      moved = false
      start.set(ev.clientX, ev.clientY)
      const pad = hit(ev)
      if (!pad) return
      ev.stopImmediatePropagation()
      canvas.setPointerCapture(ev.pointerId)
      drag = pad
      pointer = ev.pointerId
      offset.subVectors(pad.group.position, point)
      this.move = undefined
      canvas.style.cursor = 'grabbing'
    })
    canvas.addEventListener('pointermove', (ev) => {
      if (!this.world) return
      if (!drag) {
        if (ev.buttons === 0) canvas.style.cursor = hit(ev) ? 'move' : ''
        return
      }
      if (pointer !== ev.pointerId || !intersect(ev) || !this.pads.includes(drag)) return
      ev.stopImmediatePropagation()
      if (map && !moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return
      moved = true
      const r = halfSpan[this.world.kind]
      point.add(offset)
      point.x = clamp(point.x, -0.88 * r, 0.88 * r)
      point.y = clamp(point.y, -0.88 * r, 0.88 * r)
      if (this.pads.some((p) => p !== drag && p.group.position.distanceTo(point) < 0.223 * r)) return
      drag.group.position.set(point.x, point.y, 0)
      this.dirty = true
      this.onTargetsChanged?.()
    })
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return
      ev.stopImmediatePropagation()
      drag = undefined
      pointer = undefined
      canvas.style.cursor = ''
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId)
    }
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      canvas.addEventListener(event, end)
  }

  private shadows(k: Robot) {
    this.occlusion = []
    const add = (name: string, width: number, depth: number, offset: number, opacity: number) => {
      const mesh = contact(width, depth, opacity)
      this.workspace.add(mesh)
      this.occlusion.push({ name, mesh, offset, opacity })
    }
    if (k === 'biped') {
      add('chassis', 0.269, 0.22, 0.082, 0.19)
      for (const side of ['right', 'left']) add(side + '_sole', 0.153, 0.096, 0.015, 0.53)
    } else if (k === 'quad') {
      add('plate', 0.4, 0.297, 0.098, 0.22)
      for (const s of ['rf', 'lf', 'rh', 'lh']) add(s, 0.061, 0.056, 0.072, 0.46)
    } else if (k === 'spot') {
      add('body', 1.72, 1, 0.445, 0.21)
      for (const s of ['fl', 'fr', 'hl', 'hr']) add(s + '_lleg', 0.28, 0.22, 0.3365, 0.45)
    } else {
      for (const s of ['left_link0', 'right_link0']) add(s, 0.58, 0.49, 0.001, 0.45)
      for (const s of cubeColors) add(s, 0.12, 0.12, 0.0225, 0.48)
    }
  }
  reset(shuffle = false) {
    if (!this.world) return
    const k = this.world.kind
    layout(k, shuffle).forEach((p, i) => this.pads[i].group.position.set(p.x, p.y, 0))
    this.trail.count = 0
    this.lastTrail.set(this.world.pose.x, this.world.pose.y)
    this.lastPosition.set(this.world.pose.x, this.world.pose.y, 0)
    this.setView('orbit', false)
    this.sync()
  }
  setView(mode: View, animated = true) {
    const w = this.world
    if (!w) return
    this.view = mode
    this.manualCamera = false
    this.frameOrbit()
    const k = w.kind,
      pose = w.pose,
      p = view[k]
    const top = mode === 'top',
      follow = mode === 'follow'
    const closeup = follow && k === 'arms'
    const distance = top ? halfSpan[k] * 4.65 + (k === 'arms' ? 1.98 : 0) : closeup ? 1.79 : p.dist
    // Leave room for the camera controls below the feet on short phones.
    const height = this.renderer.domElement.clientHeight
    const clearance = k === 'arms' ? 160 : k === 'biped' ? 480 : 270
    const padding = mode === 'orbit' && height < 340 ? 1 + (340 - height) / clearance : 1
    const narrow = padding * Math.max(1, (top ? 1 : p.aspect) / this.camera.aspect)
    const pitch = top ? Math.PI / 2 - 0.0004 : follow ? 0.42 : p.pitch
    this.followAngle = pose.yaw + followOffset
    const azimuth =
      k === 'quad' || k === 'spot'
        ? T.MathUtils.lerp(p.angle, -0.88, clamp((narrow - 1) * 6, 0, 1))
        : p.angle
    const angle = top ? -Math.PI / 2 : closeup ? -0.39 : follow ? this.followAngle : azimuth
    const target = top
      ? new T.Vector3()
      : closeup
        ? this.toolFocus(w)
        : new T.Vector3(k === 'arms' ? -0.109 : pose.x, pose.y, p.height)
    if (closeup) this.focus.copy(target)
    const to = { distance: distance * narrow, angle, pitch }
    if (animated && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Follow an arc around the focus. A chord between opposite views can
      // pass straight through the chassis, even with both endpoints clear.
      const eye = v.subVectors(this.camera.position, this.controls.target)
      const from = {
        distance: eye.length(),
        angle: Math.atan2(eye.y, eye.x),
        pitch: Math.atan2(eye.z, Math.hypot(eye.x, eye.y)),
      }
      to.angle = from.angle + wrap(angle - from.angle)
      this.move = {
        start: performance.now(),
        duration: 510,
        from,
        to,
        oldTarget: this.controls.target.clone(),
        target,
      }
    } else {
      this.move = undefined
      this.controls.target.copy(target)
      this.placeCamera(to.distance, to.angle, to.pitch)
      this.controls.update()
    }
    this.dirty = true
  }
  private placeCamera(distance: number, angle: number, pitch: number) {
    const ground = distance * Math.cos(pitch)
    this.camera.position
      .set(ground * Math.cos(angle), ground * Math.sin(angle), distance * Math.sin(pitch))
      .add(this.controls.target)
  }
  private toolFocus(w: World) {
    const l = tcp(w, 'left'),
      r = tcp(w, 'right')
    const t = clamp(0.5 + (l.z - r.z) * 1.75, 0, 1)
    // Keep the work surface above the transport controls when both hands park.
    const height = 0.082 + Math.min(l.z, r.z, 0.19) * 0.4
    return new T.Vector3(l.x + (r.x - l.x) * t, l.y + (r.y - l.y) * t, height)
  }
  setDark(dark: boolean) {
    this.dark = dark
    this.scene.background = new T.Color(dark ? 0x1d242e : 0xebeff2)
    this.floor?.setDark(dark)
    this.trail.material.color.setHex(dark ? 0xc5d5e9 : 0x41516b)
    for (const { mesh } of this.occlusion) mesh.material.uniforms.dark.value = +dark
    this.dirty = true
  }
  setGrid(on: boolean) {
    this.gridOn = on
    if (this.floor) this.floor.uniforms.grid.value = +on
    this.dirty = true
  }
  setTrace(on: boolean) {
    this.traceOn = on
    this.trail.visible = on
    this.dirty = true
  }
  highlight(actuator: number) {
    const w = this.world
    if (!w) return
    const target = actuator < 0 ? -1 : w.m.jnt_bodyid[w.m.actuator_trnid[actuator * 2]]
    if (target === this.hovered) return
    this.hovered = target
    for (const [id, group] of this.bindings) {
      // Kit materials are shared between links. Isolate only those needed for inspection.
      group.traverse((obj) => {
        if (!(obj instanceof T.Mesh) || !obj.material.emissive) return
        if (id === target) {
          obj.userData.original = obj.material
          obj.material = obj.material.clone()
          obj.material.emissive.setHex(0xff4100)
          obj.material.emissiveIntensity = 0.86
        } else if (obj.userData.original) {
          obj.material.dispose()
          obj.material = obj.userData.original
          delete obj.userData.original
        }
      })
    }
    this.dirty = true
  }
  sync(draft?: World) {
    const w = draft ?? this.world
    if (!w) return
    const p = w.d.xpos,
      q = w.d.xquat
    for (const [i, link] of this.bindings) {
      link.position.fromArray(p, 3 * i)
      link.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
    }
    const k = w.kind,
      pose = w.pose,
      r = halfSpan[k]
    for (const { name, mesh, offset, opacity } of this.occlusion) {
      const link = this.bindings.get(w.bodies.indexOf(name))!
      const foot = name.endsWith('_lleg') || name.length === 2
      v.set(0, 0, foot ? -offset : 0)
        .applyQuaternion(link.quaternion)
        .add(link.position)
      const h = Math.max(0, v.z - (foot ? (k === 'spot' ? 0.025 : 0.004) : offset))
      mesh.position.set(v.x, v.y, 0.00062 * r)
      mesh.material.uniforms.opacity.value = opacity * Math.exp(-h / (0.048 * r))
      mesh.rotation.z = pose.yaw
    }
    if (this.view === 'follow' && k === 'arms') {
      this.focus.copy(this.toolFocus(w))
      this.move?.target.copy(this.focus)
    } else if (this.view !== 'top') {
      const displacement = v.set(pose.x, pose.y, 0).sub(this.lastPosition)
      this.followAngle = pose.yaw + followOffset
      if (this.move) {
        this.move.target.add(displacement)
        if (this.view === 'follow') this.move.to.angle += wrap(this.followAngle - this.move.to.angle)
      } else {
        this.controls.target.add(displacement)
        this.camera.position.add(displacement)
      }
    }
    this.lastPosition.set(pose.x, pose.y, 0)
    this.floor!.setCenter(pose.x, pose.y)
    this.key.target.position.copy(this.lastPosition)
    this.key.position.set(0.72, -1.34, 2.32).multiplyScalar(view[k].shadow).add(this.lastPosition)
    // Orbit, zoom and theme changes can reuse the last pose's shadow map.
    this.key.shadow.needsUpdate = true
    if (
      !draft &&
      this.traceOn &&
      k !== 'arms' &&
      this.trail.count < 800 &&
      Math.hypot(pose.x - this.lastTrail.x, pose.y - this.lastTrail.y) > r * 0.031
    ) {
      this.trail.setMatrixAt(
        this.trail.count++,
        new T.Matrix4().compose(
          new T.Vector3(pose.x, pose.y, 0.0016 * r),
          identity,
          new T.Vector3(r * 0.0055, r * 0.0055, 1),
        ),
      )
      this.trail.instanceMatrix.needsUpdate = true
      this.lastTrail.set(pose.x, pose.y)
    }
    this.dirty = true
  }
  sense(crop?: Crop) {
    const output = crop ? this.detailFrame : this.lastFrame
    if (crop) {
      this.sensor.position.set(crop.x, crop.y, 9)
      this.sensor.zoom = 1 / crop.scale
      this.sensor.updateProjectionMatrix()
    }
    const rt = this.renderer.getRenderTarget()
    const shadow = this.renderer.shadowMap.autoUpdate
    try {
      this.renderer.shadowMap.autoUpdate = false
      this.renderer.setRenderTarget(this.target)
      this.renderer.render(this.scene, this.sensor)
      this.renderer.readRenderTargetPixels(this.target, 0, 0, SIZE, SIZE, output)
    } finally {
      this.renderer.setRenderTarget(rt)
      this.renderer.shadowMap.autoUpdate = shadow
      if (crop) {
        this.sensor.position.set(0, 0, 9)
        this.sensor.zoom = 1
        this.sensor.updateProjectionMatrix()
      }
    }
    return output
  }
  render(now: number) {
    const dt = clamp((now - this.lastRender) / 1000, 0, 0.1)
    this.lastRender = now
    this.previousEye.copy(this.camera.position)
    if (this.move) {
      const m = this.move
      const t = ease(clamp((now - m.start) / m.duration, 0, 1))
      this.controls.target.lerpVectors(m.oldTarget, m.target, t)
      this.placeCamera(
        T.MathUtils.lerp(m.from.distance, m.to.distance, t),
        T.MathUtils.lerp(m.from.angle, m.to.angle, t),
        T.MathUtils.lerp(m.from.pitch, m.to.pitch, t),
      )
      if (t === 1) this.move = undefined
      this.dirty = true
    } else if (this.view === 'follow') {
      // Damping follows elapsed display time and finishes settling even
      // when a command has just stopped advancing the physics world.
      const target = this.controls.target
      if (this.world?.kind === 'arms') {
        const delta = v.subVectors(this.focus, target).multiplyScalar(1 - Math.exp(-12 * dt))
        this.camera.position.add(delta)
        target.add(delta)
      } else {
        const eye = v.subVectors(this.camera.position, target)
        const turn = wrap(this.followAngle - Math.atan2(eye.y, eye.x))
        this.camera.position.copy(target).add(eye.applyAxisAngle(zAxis, turn * (1 - Math.exp(-4.5 * dt))))
      }
    }
    const controls = this.controls
    const azimuth = controls.getAzimuthalAngle()
    controls.update()
    // Small damping steps can accumulate without a change event. Near the
    // pole the camera can also turn in place, barely moving the eye.
    if (
      this.previousEye.distanceToSquared(this.camera.position) > 1e-12 ||
      Math.abs(controls.getAzimuthalAngle() - azimuth) > 1e-6
    ) {
      this.requestFrame?.()
    } else if (this.manualCamera && controls.enableDamping) {
      const pitch = controls.getPolarAngle()
      if (pitch === controls.minPolarAngle || pitch === controls.maxPolarAngle) {
        // A clamped orbit can still have outward momentum. Drain it before
        // sleeping so the next drag can immediately move away from the limit.
        controls.enableDamping = false
        controls.update()
        controls.enableDamping = true
      }
    }
    if (this.dirty) {
      this.renderer.render(this.scene, this.camera)
      if (this.detail && this.world)
        this.ambient.apply(this.renderer, this.scene, this.camera, view[this.world.kind].dist * 0.052)
      this.dirty = false
    }
  }
  /** Choose which targets to include when staging a recorded demonstration. */
  includeMarkers(colors: readonly Color[]) {
    this.pads.forEach((p) => (p.group.visible = colors.includes(p.color)))
    this.dirty = true
  }
  get markers(): Array<Point & { color: Color }> {
    return this.pads.map((p) => ({ color: p.color, x: p.group.position.x, y: p.group.position.y }))
  }
}
