import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { canvasTexture } from '../view'

// The match and free-grip rigs share a net centred at (0.5, 1), with Z up.
export const halfWidth = 6
export const halfLength = 10.24
const benchOffset = 5.6

// Keep the paint, the light falloff and the players' shadows on one receiver.
// All drawing coordinates are centimetres measured from the centre of the net.
export function matchFloor() {
  const w = halfWidth * 100,
    h = halfLength * 100
  const map = canvasTexture(2 * w, 2 * h, (ctx) => {
    ctx.translate(w, h)
    const pool = (x: number, y: number, rx: number, ry: number, color: string) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(rx, ry)
      const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
      gradient.addColorStop(0, color)
      gradient.addColorStop(1, color.slice(0, 7) + '00')
      ctx.fillStyle = gradient
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }

    ctx.fillStyle = '#0b2847'
    ctx.fillRect(-w, -h, 2 * w, 2 * h)
    ctx.fillStyle = '#030d1640'
    for (let y = -900; y <= 900; y += 180) ctx.fillRect(-w, y, 2 * w, 0.7)
    for (const s of [-1, 1]) {
      ctx.fillStyle = '#0a1d37'
      ctx.fillRect(s * 374, -791, -s * 3, 1582)
      ctx.fillRect(-374, s * 791, 748, -s * 3)
      pool(s * 407, 0, 180, 850, '#0076a856')
      pool(0, s * 792, 440, 210, '#2375b047')
    }

    ctx.fillStyle = '#07654e'
    ctx.fillRect(-370, -787, 740, 1574)
    for (const x of [-185, 0, 185]) {
      ctx.fillStyle = '#002c2940'
      ctx.fillRect(x - 0.6, -787, 0.6, 1574)
      ctx.fillStyle = '#92ffdd2a'
      ctx.fillRect(x, -787, 0.6, 1574)
    }
    // The singles and doubles boundaries include all 4 cm of white paint.
    ctx.fillStyle = '#e9f5ed'
    for (const s of [-1, 1]) {
      for (const x of [259, 305]) ctx.fillRect(s * x, -670, -s * 4, 1340)
      for (const y of [594, 670]) ctx.fillRect(-305, s * y, 610, -s * 4)
      ctx.fillRect(-305, s * 198, 610, s * 4)
      ctx.fillRect(-2, s * 198, 4, s * (670 - 198))
      pool(0, s * 310, 495, 508, '#6be5a629')
      for (const side of [-1, 1]) {
        pool(side * 270, s * 235, 110, 350, '#199c9617')
        pool(side * 365, s * 770, 440, 492, '#00192c8b')
      }
    }
    // The top tape and posts cast real shadows. Project the average
    // occlusion of the fine cord grid along the same key-light direction.
    ctx.save()
    ctx.transform(1, 0, 3.2 / 2.8, 1, 0, 0)
    const web = ctx.createLinearGradient(0, -58, 0, -29)
    web.addColorStop(0, '#00292300')
    web.addColorStop(0.1, '#00292312')
    web.addColorStop(0.9, '#00292312')
    web.addColorStop(1, '#00292300')
    ctx.fillStyle = web
    ctx.fillRect(-305, -58, 610, 29)
    ctx.restore()
    // Diffuse shadow along the boards, and contact under the weighted posts
    // and each player's bench. Neither requires another shadow map.
    ctx.save()
    for (const size of [w, h]) {
      const shade = ctx.createLinearGradient(-size, 0, size, 0)
      for (const s of [0, 1]) {
        shade.addColorStop(s, '#020d1ae8')
        shade.addColorStop(Math.abs(s - 0.035), '#03132182')
        shade.addColorStop(Math.abs(s - 0.2), '#02132700')
      }
      ctx.fillStyle = shade
      ctx.fillRect(-size, -h, size * 2, h * 2)
      ctx.rotate(Math.PI / 2)
    }
    ctx.restore()
    for (const s of [-1, 1]) {
      pool(s * 333, 0, 55, 24, '#02151cd4')
      pool(532, s * benchOffset * 100, 62, 221, '#000b17db')
      pool(531, s * (benchOffset - 1.45) * 100, 39, 48, '#000512f8')
      for (const leg of [-88, 88]) pool(533, s * benchOffset * 100 + leg, 45, 24, '#020913df')
    }
    // Mipmaps soften the embossed grain at broadcast distance.
    const grain = document.createElement('canvas')
    grain.width = grain.height = 128
    const tile = grain.getContext('2d')!
    const pixels = tile.createImageData(128, 128)
    let seed = 1337
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const value = (seed >>> 31) * 255
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value
      pixels.data[i + 3] = (seed >>> 24) % (value ? 7 : 15)
    }
    tile.putImageData(pixels, 0, 0)
    ctx.fillStyle = ctx.createPattern(grain, 'repeat')!
    ctx.fillRect(-w, -h, w * 2, h * 2)
  })
  const floor = new T.Mesh(
    new T.PlaneGeometry(halfWidth * 2, halfLength * 2).translate(0.5, 1, 0),
    new T.MeshStandardMaterial({ map, roughness: 0.69 }),
  )
  floor.receiveShadow = true
  return floor
}

type Point = [number, number, number]

// All the small components of each fixture share a single draw and shadow pass.
class Fixture {
  private parts: T.BufferGeometry[] = []

  private add(g: T.BufferGeometry, hex: number) {
    const geometry = g.index ? g.toNonIndexed() : g
    const color = new T.Color(hex)
    const values = new Float32Array(geometry.attributes.position.count * 3)
    for (let i = 0; i < values.length; i += 3) color.toArray(values, i)
    geometry.setAttribute('color', new T.BufferAttribute(values, 3))
    this.parts.push(geometry)
  }

  box(at: Point, size: Point, color: number, radius = 0, tilt = 0) {
    const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new T.BoxGeometry(...size)
    this.add(g.rotateX(tilt).translate(...at), color)
  }

  rod(a: Point, b: Point, radius: number, color: number) {
    const p = new T.Vector3(...a)
    const d = new T.Vector3(...b).sub(p)
    const g = new T.CylinderGeometry(radius, radius, d.length(), 12)
    p.addScaledVector(d, 0.5)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()))
    this.add(g.translate(p.x, p.y, p.z), color)
  }

  finish() {
    const g = mergeGeometries(this.parts)
    for (const part of this.parts) part.dispose()
    const mesh = new T.Mesh(
      g,
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.59, metalness: 0.12 }),
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
}

// Net coordinates are local to the solver box. Keep the top fold exactly on
// its upper face, and all counterweights outside the doubles boundaries.
export function competitionNet([, span, height]: number[]) {
  const map = canvasTexture(32, 32, (ctx) => {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(15, 0, 2, 32)
    ctx.fillRect(0, 15, 32, 2)
    ctx.fillRect(14, 14, 4, 4)
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(344, 41)
  const width = 2 * span
  const depth = 2 * height - 0.038
  const mesh = new T.Mesh(
    new T.PlaneGeometry(width, depth)
      .rotateX(Math.PI / 2)
      .rotateZ(Math.PI / 2)
      .translate(0, 0, -0.019),
    new T.MeshBasicMaterial({
      map,
      color: 0x071420,
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
    }),
  )
  mesh.material.forceSinglePass = true
  const kit = new Fixture()
  kit.box([0, 0, height - 0.02], [0.012, width, 0.04], 0xf2eee6, 0.004)
  kit.box([0, 0, height - 0.034], [0.013, width, 0.0025], 0xb6c4cc)
  kit.rod([0, -span, -height + 0.005], [0, span, -height + 0.005], 0.005, 0x1b3040)
  const floor = -height - 0.76
  for (const side of [-1, 1]) {
    const edge = span * side
    for (const [z, color, radius] of [
      [height, 0x9daab5, 0.03],
      [height - 0.043, 0x192a3e, 0.031],
      [-height, 0x2d4357, 0.029],
    ]) {
      kit.rod([0, edge, z - 0.009], [0, edge, z + 0.009], radius, color)
    }
    kit.box([0, edge + side * 0.29, floor + 0.077], [0.265, 0.58, 0.115], 0x143d68, 0.025)
    kit.box([0, edge + side * 0.28, floor + 0.022], [0.28, 0.56, 0.041], 0x0b1d2b, 0.01)
    kit.rod([0, edge, floor + 0.12], [0, edge, floor + 0.34], 0.049, 0x153355)
    kit.rod([0, edge, floor + 0.32], [0, edge, floor + 0.34], 0.051, 0x96adbd)
    kit.rod([0, edge, floor + 0.31], [0, edge + side * 0.31, floor + 0.105], 0.018, 0x204b6d)
    for (const s of [-1, 1]) {
      const y = edge + side * 0.54
      kit.rod([s * 0.11, y, floor + 0.055], [s * 0.15, y, floor + 0.055], 0.055, 0x121c29)
      kit.rod([s * 0.15, y, floor + 0.055], [s * 0.153, y, floor + 0.055], 0.022, 0x788795)
    }
  }
  mesh.add(kit.finish())
  return mesh
}

// Receding team benches, gear bag and capped shuttle tubes.
export function benches() {
  const kit = new Fixture()
  const y = -0.67
  for (const side of [-1, 1]) {
    const x = side * benchOffset
    const trim = side === 1 ? 0x2764aa : 0xbb5b3f
    kit.box([x, y, 0.42], [2.15, 0.46, 0.075], 0x253c51, 0.025)
    kit.box([x, y + 0.18, 0.64], [2.15, 0.05, 0.38], 0x1b2e46, 0.02, -0.18)
    kit.box([x, y + 0.19, 0.811], [2.12, 0.06, 0.033], 0x40566b, 0.012)
    for (const s of [-1, 1]) {
      const leg = x + s * 0.88
      kit.box([leg, y, 0.204], [0.062, 0.32, 0.39], 0x263948)
      kit.box([leg, y, 0.025], [0.12, 0.52, 0.05], 0x101920, 0.012)
    }
    const bag = x + side * 0.55
    kit.box([bag, y - 0.025, 0.6], [0.76, 0.33, 0.29], 0x101d30, 0.115)
    for (const s of [-1, 1]) {
      kit.box([bag + s * 0.19, y - 0.025, 0.6], [0.038, 0.34, 0.296], trim, 0.017)
      kit.rod([bag + s * 0.16, y - 0.07, 0.73], [bag + s * 0.08, y - 0.07, 0.818], 0.013, 0x0c1420)
    }
    kit.rod([bag - 0.08, y - 0.07, 0.818], [bag + 0.08, y - 0.07, 0.818], 0.016, 0x0c1420)
    const crate = x - side * 1.45
    kit.box([crate, y, 0.18], [0.49, 0.42, 0.34], 0x143148, 0.035)
    kit.box([crate, y, 0.365], [0.5, 0.43, 0.055], 0x63788a, 0.018)
    for (const offset of [-0.12, 0, 0.12]) {
      const u = crate + offset
      kit.rod([u, y, 0.39], [u, y, 0.76], 0.04, 0x193958)
      kit.rod([u, y, 0.66], [u, y, 0.713], 0.041, trim)
      kit.rod([u, y, 0.755], [u, y, 0.77], 0.042, 0x9badba)
    }
  }
  return kit.finish()
}
