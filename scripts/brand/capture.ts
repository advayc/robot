// Renders the simulated biped on a plain background for the ASCII engraving.
import * as T from 'three'
import { loadWorld } from '../../src/sim/load'
import { links } from '../../src/scene/robots'

const canvas = document.querySelector('canvas')!
const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
renderer.outputColorSpace = T.SRGBColorSpace
renderer.toneMapping = T.NeutralToneMapping
const scene = new T.Scene()
const camera = new T.PerspectiveCamera(24, canvas.width / canvas.height, 0.01, 20)
camera.up.set(0, 0, 1)

declare global {
  interface Window { capture: (opts: { hands: number[]; az: number; el: number }) => Promise<{ color: string; mask: string }> }
}

window.capture = async ({ hands, az, el }) => {
  const w = await loadWorld('biped')
  const model = await links(w)
  scene.clear()
  scene.background = new T.Color(0xffffff)
  scene.add(new T.HemisphereLight(0xffffff, 0x888888, 1.6))
  const key = new T.DirectionalLight(0xffffff, 2.4)
  key.position.set(1.2, -1.5, 2.2)
  const rim = new T.DirectionalLight(0xffffff, 0.8)
  rim.position.set(-1, 1, 1)
  scene.add(key, rim)
  const groups: [number, T.Group][] = []
  for (const [name, obj] of model) {
    scene.add(obj)
    groups.push([w.bodies.indexOf(name), obj])
  }
  w.ctrl[4] = hands[0]
  w.ctrl[5] = hands[1]
  for (let i = 0; i < Math.round(1.2 / w.dt); i++) w.step()
  const p = w.d.xpos, q = w.d.xquat
  for (const [i, link] of groups) {
    link.position.fromArray(p, 3 * i)
    link.quaternion.set(q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3], q[i * 4])
  }
  const pose = w.pose
  const target = new T.Vector3(pose.x, pose.y, 0.125)
  const dist = 0.78
  camera.position.set(Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el)).multiplyScalar(dist).add(target)
  camera.lookAt(target)
  renderer.render(scene, camera)
  const color = canvas.toDataURL('image/png')
  // Mask pass: yellow parts white, everything else black.
  const saved = new Map<T.Mesh, T.Material | T.Material[]>()
  const white = new T.MeshBasicMaterial({ color: 0xffffff }), black = new T.MeshBasicMaterial({ color: 0x000000 })
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    saved.set(o, o.material)
    const m = o.material as T.MeshStandardMaterial
    o.material = m.color && m.color.getHex() === new T.Color(0xffc612).getHex() ? white : black
  })
  scene.background = new T.Color(0x000000)
  renderer.render(scene, camera)
  const mask = canvas.toDataURL('image/png')
  saved.forEach((m, o) => (o.material = m))
  return { color, mask }
}
