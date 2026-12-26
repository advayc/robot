// Renders simulated robots on a transparent background for the overview page.
import * as T from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { loadWorld } from '../../src/sim/load'
import { links } from '../../src/scene/robots'
import type { Robot } from '../../src/sim/physics'

const canvas = document.querySelector('canvas')!
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
renderer.outputColorSpace = T.SRGBColorSpace
renderer.toneMapping = T.NeutralToneMapping
renderer.toneMappingExposure = 0.92
renderer.setClearColor(0x000000, 0)
const pmrem = new T.PMREMGenerator(renderer)
const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

type Shot = { robot: Robot; ctrl?: Record<number, number>; az: number; el: number; dist: number; z: number; fov?: number; settle?: number }
declare global {
  interface Window { capture: (shot: Shot, width: number, height: number) => Promise<string> }
}

window.capture = async (shot, width, height) => {
  canvas.width = width
  canvas.height = height
  renderer.setSize(width, height, false)
  const camera = new T.PerspectiveCamera(shot.fov ?? 24, width / height, 0.01, 40)
  camera.up.set(0, 0, 1)
  const w = await loadWorld(shot.robot)
  const model = await links(w)
  const scene = new T.Scene()
  scene.environment = environment
  scene.environmentIntensity = 0.45
  scene.add(new T.HemisphereLight(0xe9f4ff, 0xe0e4e8, 0.9))
  const key = new T.DirectionalLight(0xfff8ee, 2.2)
  key.position.set(1.2, -1.6, 2.4)
  const fill = new T.DirectionalLight(0xd4e6ff, 0.8)
  fill.position.set(-1, 2, 2)
  scene.add(key, fill)
  const groups: [number, T.Group][] = []
  for (const [name, obj] of model) {
    scene.add(obj)
    groups.push([w.bodies.indexOf(name), obj])
  }
  for (const [i, v] of Object.entries(shot.ctrl ?? {})) w.ctrl[+i] = v
  for (let i = 0; i < Math.round((shot.settle ?? 1.2) / w.dt); i++) w.step()
  const p = w.d.xpos, q = w.d.xquat
  for (const [i, link] of groups) {
    link.position.fromArray(p, 3 * i)
    link.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
  }
  const pose = w.pose
  const target = new T.Vector3(shot.robot === 'arms' ? -0.05 : pose.x, shot.robot === 'arms' ? 0 : pose.y, shot.z)
  camera.position
    .set(Math.cos(shot.az) * Math.cos(shot.el), Math.sin(shot.az) * Math.cos(shot.el), Math.sin(shot.el))
    .multiplyScalar(shot.dist)
    .add(target)
  camera.lookAt(target)
  renderer.render(scene, camera)
  const url = canvas.toDataURL('image/png')
  w.dispose()
  return url
}
