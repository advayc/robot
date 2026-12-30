import * as T from 'three'
import { baseball, field } from '../baseball/field'
import { canvasTexture } from '../view'
import { crest, stands } from '../half-court/venue'
import type { SportGame } from './contract'
import { goalNet } from '../penalties/net'
import { halfWidth, height, tube } from '../penalties/physics'
export type FieldSport = 'volleyball' | 'dodgeball' | 'penalties' | 'baseball'
const V = T.Vector3

function floor(sport: FieldSport, court: SportGame['court']) {
  const soccer = sport === 'penalties'
  const net = sport === 'volleyball'
  const length = 32,
    width = 24
  const map = canvasTexture(length * 80, width * 80, (c) => {
    // Coordinates share the simulation's metre scale. The goal line is x = 0.
    c.translate(length * 40, width * 40)
    c.scale(80, 80)
    c.fillStyle = '#10233d'
    c.fillRect(-16, -12, 32, 24)
    if (soccer) {
      c.translate(6, 0)
      for (let i = -11; i < 5; i++) {
        c.fillStyle = i % 2 ? '#23734d' : '#2a8153'
        c.fillRect(i * 2, -12, 2, 24)
      }
      c.fillStyle = '#1a5543'
      c.fillRect(0, -12, 12, 24)
      c.lineWidth = 0.11
      c.strokeStyle = '#f2f5e3'
      c.strokeRect(-16.5, -20.16, 16.5, 40.32)
      c.strokeRect(-5.5, -9.16, 5.5, 18.32)
      c.beginPath()
      const end = Math.acos(5.5 / 9.15)
      c.arc(-11, 0, 9.15, Math.PI - end, Math.PI + end)
      c.stroke()
      c.fillStyle = c.strokeStyle
      c.beginPath()
      c.arc(-11, 0, 0.12, 0, Math.PI * 2)
      c.fill()
    } else {
      const a = court.length / 2,
        b = court.width / 2
      c.fillStyle = net ? '#157f92' : '#253c67'
      c.fillRect(-a - 2.2, -b - 2.2, 2 * a + 4.4, 2 * b + 4.4)
      c.fillStyle = net ? '#e89b59' : '#31558c'
      c.fillRect(-a, -b, a * 2, b * 2)
      if (!net) {
        c.fillStyle = '#984544'
        c.fillRect(0, -b, a, b * 2)
        c.fillStyle = '#172942'
        c.fillRect(-1.3, -b, 2.6, b * 2)
        crest(c, 0, 0, 1.04)
      }
      c.lineWidth = 0.055
      c.strokeStyle = '#fff7e6'
      c.strokeRect(-a, -b, a * 2, b * 2)
      for (const x of net ? [-3, 0, 3] : [-1.3, 0, 1.3]) {
        c.beginPath()
        c.moveTo(x, -b)
        c.lineTo(x, b)
        c.stroke()
      }
      for (const side of [-1, 1]) {
        c.save()
        c.translate(0, side * (b + 1.11))
        if (side < 0) c.rotate(Math.PI)
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillStyle = '#fff7e6'
        c.font = 'bold 0.68px sans-serif'
        c.fillText(
          net ? 'R O B O T    /    V O L L E Y B A L L' : 'R O B O T    /    D O D G E B A L L',
          0,
          0,
        )
        c.restore()
      }
    }
    // Fine court grain softens highlights in low orbits.
    c.resetTransform()
    let state = 138
    const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
    for (let i = 0; i < 115000; i++) {
      c.fillStyle = i % 2 ? '#0616201a' : '#eeeada14'
      c.fillRect(rand() * c.canvas.width, rand() * c.canvas.height, soccer ? 0.9 : 3, soccer ? 4 : 0.9)
    }
  })
  const mesh = new T.Mesh(
    new T.PlaneGeometry(length, width),
    new T.MeshStandardMaterial({ map, roughness: soccer ? 0.97 : 0.64 }),
  )
  mesh.position.x = soccer ? -6 : 0
  mesh.receiveShadow = true
  return mesh
}

export function buildVenue(scene: T.Scene, sport: FieldSport, court: SportGame['court']) {
  if (sport === 'baseball') {
    field(scene)
    return { prepare: () => {}, goal: null }
  }
  const soccer = sport === 'penalties'
  const center = soccer ? -6 : 0
  const plane = new T.Plane()
  stands(scene, plane, center)
  scene.add(floor(sport, court))
  function post(from: T.Vector3, to: T.Vector3, r: number, color = 0xfafaf5) {
    const d = to.clone().sub(from)
    const mesh = new T.Mesh(
      new T.CylinderGeometry(r, r, d.length(), 20),
      new T.MeshStandardMaterial({ color, roughness: 0.48 }),
    )
    mesh.position.lerpVectors(from, to, 0.5)
    mesh.quaternion.setFromUnitVectors(new V(0, 1, 0), d.normalize())
    mesh.castShadow = true
    scene.add(mesh)
  }
  const goal = soccer ? goalNet() : null
  const points: T.Vector3[] = []
  function net(origin: T.Vector3, a: T.Vector3, b: T.Vector3) {
    for (const [along, across] of [
      [a, b],
      [b, a],
    ]) {
      const n = Math.ceil(along.length() / 0.1)
      for (let i = 0; i <= n; i++) {
        const start = origin.clone().addScaledVector(along, i / n)
        points.push(start, start.clone().add(across))
      }
    }
  }
  if (goal) {
    scene.add(goal.mesh)
    const edge = halfWidth + tube
    const top = height + tube
    for (const sign of [-1, 1]) {
      const y = sign * edge
      post(new V(0, y, 0), new V(0, y, top), tube)
    }
    post(new V(0, -edge - tube, top), new V(0, edge + tube, top), tube)
  } else if (court.netHeight) {
    const h = court.netHeight,
      w = court.width / 2 + 0.48
    for (const s of [-1, 1]) {
      post(new V(0, s * w, 0), new V(0, s * w, h + 0.07), 0.057)
      post(new V(0, s * w, 0), new V(0, s * w, h - 0.5), 0.113, 0x1c4688)
      for (let i = 0; i < 8; i++)
        post(
          new V(0, s * (w - 0.48), h + i / 10),
          new V(0, s * (w - 0.48), h + (i + 1) / 10),
          0.016,
          i % 2 ? 0xff4328 : 0xffffff,
        )
    }
    post(new V(0, -w, h - 0.03), new V(0, w, h - 0.03), 0.03)
    post(new V(0, -w, h - 1), new V(0, w, h - 1), 0.017)
    net(new V(0, -w, h - 1), new V(0, 2 * w, 0), new V(0, 0, 0.96))
  }
  if (points.length)
    scene.add(
      new T.LineSegments(
        new T.BufferGeometry().setFromPoints(points),
        new T.LineBasicMaterial({
          color: 0x142333,
          transparent: true,
          opacity: 0.58,
          depthWrite: false,
        }),
      ),
    )
  function prepare(camera: T.Vector3) {
    const n = plane.normal.set(center - camera.x, -camera.y, 0)
    const slope = camera.z / Math.max(1, n.length())
    n.normalize()
    plane.constant = -center * n.x + 7 + 36 * T.MathUtils.smoothstep(slope, 0.41, 0.8)
  }
  return { prepare, goal }
}

export function matchBall(sport: FieldSport, radius: number) {
  if (sport === 'baseball') return baseball()
  const map = canvasTexture(512, 256, (c) => {
    c.fillStyle = sport === 'penalties' ? '#fffdf2' : sport === 'volleyball' ? '#ffdc28' : '#d9ff3a'
    c.fillRect(0, 0, 512, 256)
    if (sport === 'penalties') {
      c.fillStyle = '#172237'
      for (let i = 0; i < 5; i++)
        for (const y of [77, 179]) {
          c.beginPath()
          for (let j = 0; j < 5; j++) {
            const a = (j * Math.PI * 2) / 5
            c.lineTo((i + (y === 77 ? 0.25 : 0.75)) * 102.4 + 31 * Math.cos(a), y + 25 * Math.sin(a))
          }
          c.fill()
        }
      c.fillRect(0, 0, 512, 30)
      c.fillRect(0, 226, 512, 30)
    } else {
      for (let i = -1; i < 5; i++) {
        c.strokeStyle = sport === 'volleyball' ? '#153eab' : '#26463c'
        c.lineWidth = sport === 'volleyball' ? 50 : 5
        c.beginPath()
        c.moveTo(i * 128, 0)
        c.bezierCurveTo(i * 128 + 120, 94, i * 128 - 18, 163, i * 128 + 64, 256)
        c.stroke()
      }
    }
  })
  const mesh = new T.Mesh(
    new T.SphereGeometry(radius, 40, 24),
    new T.MeshStandardMaterial({ map, roughness: 0.6, emissive: 0xffed92, emissiveIntensity: 0.09 }),
  )
  mesh.castShadow = true
  return mesh
}
