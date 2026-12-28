import * as T from 'three'
import { canvasTexture } from '../view'

type Sport = 'basketball' | 'badminton'

// Sections measured in each G1 link's own frame in mm. Torso +X faces forward.
type Section = [height: number, back: number, front: number, halfWidth: number]
const shirt: Section[] = [
  // Tuck the hem inside the waistband through torso lean and counter-rotation.
  [-77, -48, 53, 60],
  [-45, -60, 65, 77],
  [-39, -66, 71, 82],
  [0, -64, 72, 83],
  [34, -63, 74, 91],
  [66, -65, 78, 102],
  [119, -68, 82, 105],
  [145, -69, 86, 107],
  [174, -72, 90, 110],
  [195, -75, 89, 114],
  [218, -75, 87, 115],
  [241, -74, 83, 112],
  [265, -69, 74, 108],
  [283, -63, 65, 104],
  [297, -55, 55, 98],
  [309, -41, 43, 90],
  [316, -28, 30, 88],
  [320, 0, 0, 85],
]
const waist: Section[] = [
  [-190, -19, 27, 100],
  [-181, -55, 59, 159],
  [-146, -68, 71, 172],
  [-114, -69, 75, 169],
  [-86, -71, 75, 152],
  [-51, -71, 76, 123],
  [-13, -68, 74, 101],
  [12, -65, 72, 87],
  [21, -55, 61, 71],
]
const sleeve: Section[] = [
  [-82, -32, 37, 34],
  [-80, -44, 47, 47],
  [-31, -48, 48, 52],
  [8, -49, 50, 55],
  [29, -46, 46, 53],
  [47, -31, 31, 41],
  [54, -16, 16, 23],
  [57, 0, 0, 0],
]

function neck(x: number, back: boolean, basket: boolean) {
  const r = Math.min(1, Math.abs(x) / (basket ? 0.48 : 0.36))
  return (back ? 20 : basket ? 57 : 37) * (1 - (basket && !back ? r : r * r))
}

// The atlas has two curved shirt panels above the cuffs and waistband.
// Keep the armholes open around the shoulder pitch joints.
function tailoring(profile: Section[], kind: 'shirt' | 'leg' | 'sleeve' | 'waist', basket: boolean) {
  const position: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const top = kind === 'shirt'
  const steps = top ? 48 : 32
  const first = profile[0][0],
    last = profile.at(-1)![0]
  const n = top ? 4.6 : kind === 'sleeve' ? 2.6 : 3.2
  for (let face = 0; face < (top ? 2 : 1); face++) {
    for (const [row, [h]] of profile.entries()) {
      for (let i = 0; i <= steps; i++) {
        const u = i / steps,
          x = 2 * u - 1
        const z = top ? h - (neck(x, !!face, basket) * Math.max(0, h - 241)) / (last - 241) : h
        let j = row
        while (j > 0 && profile[j - 1][0] >= z) j--
        const upper = profile[j],
          lower = profile[j - 1] ?? upper
        const t = j ? (z - lower[0]) / (upper[0] - lower[0]) : 0
        const rear = T.MathUtils.lerp(lower[1], upper[1], t)
        const front = T.MathUtils.lerp(lower[2], upper[2], t)
        const width = T.MathUtils.lerp(lower[3], upper[3], t)
        const cut =
          top && basket
            ? 0.58 * T.MathUtils.smoothstep(z, 143, 227) * (1 - T.MathUtils.smoothstep(z, 281, 315))
            : 0
        const theta = face * Math.PI + x * (top ? Math.PI / 2 - cut : Math.PI)
        const c = Math.cos(theta),
          s = Math.sin(theta)
        // A superellipse follows the flatter chest and rounded housings.
        const k = (Math.abs(c) ** n + Math.abs(s) ** n) ** (-1 / n)
        const half = (front - rear) / 2
        const forward = (front + rear) / 2 + half * c * k
        const y = width * s * k
        // Lift the inseam between the hip housings.
        const rise =
          kind === 'waist'
            ? 30 *
              (1 - T.MathUtils.smoothstep(Math.abs(y), 5, 84)) *
              (1 - T.MathUtils.smoothstep(z, first, -112))
            : 0
        position.push(forward / 1000, y / 1000, (z + rise) / 1000)
        if (top) {
          // Keep lettering straight as the upper panels narrow around the shoulder.
          const panel = u - x * cut * 0.27 * (1 - T.MathUtils.smoothstep(Math.abs(x), 0.48, 0.89))
          uv.push((face + panel) * 0.5, 1 - (((last - z) / (last - first)) * 512) / 768)
        } else {
          const v = (z - first) / (last - first)
          uv.push((kind === 'waist' ? 0.5 : 0) + u * 0.5, (4 + 248 * v) / 768)
        }
        if (row && i) {
          const d = position.length / 3 - 1,
            a = d - steps - 2
          index.push(a, a + 1, d, a, d, d - 1)
        }
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

function fabric(basket: boolean, team: number, number: number) {
  const [base, shadow, trim] =
    team % 2 ? ['#e64a37', '#a52a35', '#ffc388'] : ['#1968dc', '#123fa4', '#80dafa']
  const ink = '#102344',
    cream = '#fff7e6'
  return canvasTexture(1024, 768, (c) => {
    const band = (x: number, y: number, w: number, h: number, color: string) => {
      c.fillStyle = color
      c.fillRect(x, y, w, h)
    }
    const stripe = (width: number, color: string) => {
      c.lineWidth = width
      c.strokeStyle = color
      c.stroke()
    }
    band(0, 0, 1024, 768, base)
    if (!basket) {
      const fade = c.createLinearGradient(0, 90, 0, 510)
      fade.addColorStop(0, base)
      fade.addColorStop(1, shadow)
      c.fillStyle = fade
      c.fillRect(0, 0, 1024, 512)
    }
    c.lineJoin = 'round'
    for (let face = 0; face < 2; face++) {
      c.save()
      c.translate(face * 512, 0)
      c.beginPath()
      c.rect(0, 0, 512, 512)
      c.clip()
      for (const edge of [0, 512]) {
        c.save()
        c.translate(edge, 0)
        if (edge) c.scale(-1, 1)
        c.beginPath()
        c.moveTo(0, 210)
        c.quadraticCurveTo(84, 300, 72, 518)
        c.lineTo(0, 518)
        c.fillStyle = shadow
        c.fill()
        stripe(8, trim)
        if (basket) {
          c.beginPath()
          c.moveTo(0, 0)
          c.lineTo(0, 245)
          stripe(54, ink)
          stripe(38, cream)
          stripe(16, trim)
        }
        c.restore()
      }
      if (!basket) {
        c.beginPath()
        c.moveTo(0, 170)
        c.lineTo(512, 34)
        stripe(72, shadow)
        stripe(48, trim)
        stripe(29, base)
      }
      c.beginPath()
      for (let x = 0; x <= 512; x += 2) c.lineTo(x, (neck(x / 256 - 1, !!face, basket) * 512) / 365)
      stripe(45, ink)
      stripe(31, cream)
      stripe(12, trim)
      c.textAlign = 'center'
      c.strokeStyle = ink
      c.fillStyle = cream
      c.font = '900 52px "Arial Black", sans-serif'
      c.lineWidth = 7
      const baseline = basket ? (face ? 117 : 166) : 193
      c.strokeText('ROBOT', 256, baseline, 230)
      c.fillText('ROBOT', 256, baseline, 230)
      c.font = '900 ' + (basket ? (face ? 274 : 216) : 175) + 'px "Arial Black", sans-serif'
      c.lineWidth = 14
      c.strokeText(String(number), 256, 361, 190)
      c.fillText(String(number), 256, 361, 190)
      band(0, 485, 512, 5, trim)
      band(0, 495, 512, 17, shadow)
      c.restore()
    }
    for (const x of [128, 384]) {
      band(x - 25, 512, 50, 256, trim)
      band(x - 18, 512, 36, 256, shadow)
    }
    band(0, 733, 512, 35, ink)
    band(0, 738, 512, 8, cream)
    band(0, 751, 512, 5, trim)
    band(512, 512, 512, 56, ink)
    band(512, 538, 512, 6, trim)
    const knit = document.createElement('canvas')
    knit.width = 8
    knit.height = 14
    const holes = knit.getContext('2d')!
    for (const y of [2, 9]) {
      holes.fillStyle = '#0017331f'
      holes.fillRect((y % 2) * 4, y, 2, 3)
      holes.fillStyle = '#ffffff2a'
      holes.fillRect((y % 2) * 4, y + 3, 2, 1)
    }
    c.fillStyle = c.createPattern(knit, 'repeat')!
    c.fillRect(0, 0, 1024, 768)
  })
}

/** Attach to cloned visual links so every piece follows the same joints and scale as the CAD. */
export function dressAthlete(links: Map<string, T.Group>, sport: Sport, team: number, number: number) {
  const basket = sport === 'basketball'
  const material = new T.MeshStandardMaterial({
    map: fabric(basket, team, number),
    roughness: 0.87,
    side: T.DoubleSide,
  })
  function fit(link: string, g: T.BufferGeometry) {
    const group = links.get(link)!
    const piece = new T.Mesh(g, material)
    piece.castShadow = group.children[0].castShadow
    piece.receiveShadow = true
    group.add(piece)
  }
  const hem = basket ? -203 : -143
  const leg = tailoring(
    [
      [hem, -32, 68, 47],
      [hem + 3, -42, 84, 60],
      [hem + 11, -42, 85, 61],
      [-118, -38, 87, 60],
      [-53, -37, 87, 60],
      [9, -37, 82, 56],
      [34, -31, 78, 47],
      [46, -18, 65, 36],
      [52, 4, 43, 19],
      [53, 20, 20, 0],
    ],
    'leg',
    basket,
  )
  fit('torso_link', tailoring(shirt, 'shirt', basket))
  fit('pelvis', tailoring(waist, 'waist', basket))
  const caps = basket ? null : tailoring(sleeve, 'sleeve', basket)
  for (const side of ['left', 'right']) {
    fit(side + '_hip_roll_link', leg)
    if (caps) fit(side + '_shoulder_roll_link', caps)
  }
}
