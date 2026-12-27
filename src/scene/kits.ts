import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { World } from '../sim/physics'

type V = [number, number, number]
type Hole = [number, number, number]
type XY = [number, number]
type Axis = 'x' | 'y' | 'z'
type Finish = T.MeshStandardMaterial

function surface(color: number, roughness = 0.36, metalness = 0.1) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}
function finishes() {
  return {
    blue: surface(0x2363ce, 0.34),
    royal: surface(0x1846a0),
    red: surface(0xd51d27, 0.31),
    darkRed: surface(0x841822),
    gold: surface(0xffc612, 0.305),
    black: surface(0x14191f, 0.49),
    rubber: surface(0x262933, 0.75),
    navy: surface(0x1a2559, 0.31),
    micro: surface(0x2825a2, 0.27),
    metal: surface(0xe1e4e8, 0.23, 0.84),
    steel: surface(0x909ba3, 0.3, 0.68),
    copper: surface(0xba772a, 0.28, 0.6),
    plastic: surface(0xefeee3),
    orange: surface(0xeb7021, 0.51),
    brown: surface(0x542c29),
    pcb: surface(0x0a675c, 0.45),
    led: new T.MeshStandardMaterial({ color: 0xffe9a0, emissive: 0xff741c, emissiveIntensity: 1.5 }),
    dark: surface(0x43171c, 0.36),
    violet: surface(0x6d5d9d),
  }
}
type Materials = ReturnType<typeof finishes>
const rad = Math.PI / 2
const flat: Record<Axis, V> = { x: [rad, rad, 0], y: [rad, 0, 0], z: [0, 0, 0] }
const upright: Record<Axis, V> = { x: [0, 0, -rad], y: [0, 0, 0], z: [rad, 0, 0] }

function place(g: T.Group, geo: T.BufferGeometry, mat: Finish, pos: V, rot: V = [0, 0, 0]) {
  const mesh = new T.Mesh(geo, mat)
  mesh.position.set(...pos)
  mesh.rotation.set(...rot)
  g.add(mesh)
  return mesh
}
function box(g: T.Group, m: Finish, sz: V, p: V, r = 0, rot?: V) {
  return place(g, r ? new RoundedBoxGeometry(...sz, 2, r) : new T.BoxGeometry(...sz), m, p, rot)
}
function wheel(g: T.Group, m: Finish, r: number, h: number, p: V, axis: Axis = 'z', n = 24) {
  return place(g, new T.CylinderGeometry(r, r, h, n), m, p, upright[axis])
}
function cut(shape: T.Shape, x: number, y: number, r: number) {
  const p = new T.Path()
  p.absarc(x, y, r, 0, Math.PI * 2, true)
  shape.holes.push(p)
}
function outline(pts: XY[], holes: Hole[] = []) {
  const s = new T.Shape(pts.map((p) => new T.Vector2(...p)))
  s.closePath()
  holes.forEach(([x, y, r]) => cut(s, x, y, r))
  return s
}
function panel(w: number, h: number, b = 1.5, holes: Hole[] = []) {
  const x = w / 2,
    y = h / 2
  return outline(
    [
      [-x + b, -y],
      [x - b, -y],
      [x, -y + b],
      [x, y - b],
      [x - b, y],
      [-x + b, y],
      [-x, y - b],
      [-x, -y + b],
    ],
    holes,
  )
}
function plate(g: T.Group, m: Finish, shape: T.Shape, p: V, axis: Axis, thick = 3, bevel = 0.32) {
  const depth = Math.max(0.05, thick - 2 * bevel)
  const geo = new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  })
  geo.translate(0, 0, -depth / 2)
  return place(g, geo, m, p, flat[axis])
}
function shift(p: V, axis: Axis, amount: number): V {
  const q: V = [...p]
  q[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] += amount
  return q
}
function bolt(
  g: T.Group,
  m: Pick<Materials, 'steel' | 'metal' | 'black'>,
  p: V,
  axis: Axis = 'x',
  sign = 1,
  r = 2.2,
) {
  wheel(g, m.steel, r * 1.18, 0.48, p, axis)
  if (sign < 0) {
    wheel(g, m.steel, r * 1.08, 1.82, shift(p, axis, -0.75), axis, 6)
    wheel(g, m.metal, r * 0.56, 0.5, shift(p, axis, -1.86), axis)
    return
  }
  // Turned head with a chamfered rim and a dark hex socket.
  const profile = [
    [r, 0.21],
    [r, 0.49 * r + 0.21],
    [0.88 * r, 0.63 * r + 0.21],
    [0, 0.63 * r + 0.21],
  ]
  const cap = new T.LatheGeometry(
    profile.map(([x, y]) => new T.Vector2(x, y)),
    16,
  )
  place(g, cap, m.metal, p, upright[axis])
  wheel(g, m.black, r * 0.43, 0.12, shift(p, axis, r * 0.63 + 0.25), axis, 6)
}
function wire(g: T.Group, m: Finish, points: V[], radius = 0.77) {
  const path = new T.CatmullRomCurve3(points.map((v) => new T.Vector3(...v)))
  place(g, new T.TubeGeometry(path, 26, radius, 7, false), m, [0, 0, 0])
}
function cable(g: T.Group, m: Materials, points: V[], axis: Axis = 'y') {
  ;[m.orange, m.red, m.brown].forEach((mat, i) =>
    wire(
      g,
      mat,
      points.map((p) => shift(p, axis, (i - 1) * 1.36)),
      0.66,
    ),
  )
}
function servo(g: T.Group, m: Materials, center: V, axis: Axis = 'x', sign = 1) {
  const [x, y, z] = center
  const parent = new T.Group()
  parent.position.set(x, y, z)
  parent.rotation.z = (axis === 'x' ? 0 : rad) + (sign === 1 ? 0 : Math.PI)
  g.add(parent)
  box(parent, m.navy, [22, 12, 23], [0, 0, -5], 0.8)
  box(parent, m.micro, [11, 12.4, 23], [2, 0, -5], 0.65)
  box(parent, m.black, [2.3, 12.8, 30], [6, 0, -5], 0.45)
  wheel(parent, m.black, 6, 3.6, [11, 0, 0], 'x')
  wheel(parent, m.plastic, 4, 4, [13, 0, 0], 'x')
  box(parent, m.violet, [10.5, 0.3, 8], [0, 6.3, -6])
  for (const dz of [-3, -5, -7]) box(parent, m.plastic, [7, 0.3, 0.52], [0, 6.51, dz])
}
function controller(g: T.Group, m: Materials, x: number, y: number, z: number) {
  const pcb = new T.Group()
  pcb.position.set(x, y, z)
  g.add(pcb)
  box(pcb, m.pcb, [1.8, 27, 52], [0, 0, 0], 0.5)
  for (const side of [-1, 1]) {
    box(pcb, m.black, [4, 3.6, 47], [-2.9, 10 * side, 0], 0.25)
    for (let i = 0; i < 16; i++) box(pcb, m.copper, [4.4, 0.84, 0.84], [-5, side * 10, i * 2.8 - 21])
    for (let i = 0; i < 10; i++) box(pcb, m.metal, [1.2, 2.1, 0.73], [-1.4, side * 6, i * 1.3 - 4])
  }
  box(pcb, m.black, [2.4, 11, 14], [-2, 0, 2], 0.45)
  box(pcb, m.steel, [6, 10, 9], [-3.5, 0, 22], 0.8)
  box(pcb, m.black, [3.8, 7, 0.45], [-3.6, 0, 26.5])
  box(pcb, m.metal, [2.6, 5.6, 10], [-2, 0, -13], 0.7)
  wheel(pcb, m.led, 1.08, 1.2, [-1.4, 5.2, -19], 'x')
}

/** All manufacturing dimensions are in millimetres here. The parent applies the SI conversion. */
function biped(part: (id: string) => T.Group, m: Materials) {
  const body = part('chassis')
  const holes: Hole[] = []
  for (const y of [-36.5, 36.5]) for (const z of [-34, -17, 0, 17, 34]) holes.push([y, z, 1.52])
  for (const y of [-20, -6.4, 0, 6.4, 20]) for (const z of [-45, -35, 44]) holes.push([y, z, 1.75])
  for (const x of [-26.5, 26.5]) plate(body, m.blue, panel(85, 103, 2.5, holes), [x, 0, 55], 'x', 3)
  for (const sign of [-1, 1]) {
    const sideHoles: Hole[] = []
    for (const x of [-18, 18]) for (let z = -36; z <= 36; z += 12) sideHoles.push([x, z, 1.55])
    sideHoles.push([0, 37, 6.35])
    plate(body, m.blue, panel(50, 102, 1.7, sideHoles), [0, sign * 41.5, 55], 'y', 3)
    for (const z of [12, 98]) {
      for (const x of [-26, 28]) bolt(body, m, [x, 36.5 * sign, z], 'x', x > 0 ? 1 : -1)
      for (const x of [-18, 18]) bolt(body, m, [x, 43 * sign, z], 'y', sign, 1.7)
    }
    box(body, m.royal, [47, 3, 93], [0, 38.5 * sign, 55])
    for (const z of [21, 88]) bolt(body, m, [28, 36.5 * sign, z])
    servo(body, m, [0, sign * 32, 92], 'y', sign)
    wheel(body, m.black, 6.8, 5, [0, 46 * sign, 92], 'y')
    wheel(body, m.plastic, 4.5, 4, [0, 49 * sign, 92], 'y')
    wheel(body, m.black, 9.3, 4, [0, 27 * sign, 1.4])
    wheel(body, m.steel, 6.5, 4, [0, 27 * sign, -1.1])
  }
  for (const z of [5, 105]) {
    plate(
      body,
      m.blue,
      panel(
        50,
        80,
        2,
        [-27, 27].flatMap((y) => [-15, 15].map((x) => [x, y, 1.67] as Hole)),
      ),
      [0, 0, z],
      'z',
      3,
    )
    for (const x of [-15, 15]) for (const y of [-27, 27]) bolt(body, m, [x, y, z + 1.6], 'z', 1, 1.75)
  }
  box(body, m.black, [43, 67, 66], [0, 0, 46], 1.5)
  controller(body, m, -31, 0, 53)
  for (const s of [-1, 1]) {
    box(body, m.royal, [4, 5, 77], [-29, 29 * s, 54], 0.8)
    cable(body, m, [
      [-37, s * 10, 40],
      [-39, s * 14, 21],
      [-34, s * 21, 8],
      [-14, s * 12, -12],
      [-5, s * 6, -42],
      [-1, s * 18, -60],
      [-6, s * 25, -59],
    ])
  }
  // Red standoff-mounted 5 by 5 matrix and separate lenses.
  for (const y of [-18, 18])
    for (const z of [50, 86]) {
      wheel(body, m.copper, 2.3, 4, [30, y, z], 'x', 6)
      bolt(body, m, [35.6, y, z], 'x', 1, 1.6)
    }
  plate(body, m.red, panel(45, 46, 5.5), [33.5, 0, 68], 'x', 3.2)
  box(body, m.darkRed, [2, 33, 33], [35.5, 0, 68], 1)
  for (let i = -2; i <= 2; i++)
    for (let j = -2; j <= 2; j++) {
      const on = (j === 2 - i && i >= 0) || (j === 2 + i && i <= 0) || i === 0
      wheel(body, m.dark, 2.31, 1, [36.75, i * 6.28, 68 + j * 6.28], 'x', 16)
      wheel(body, on ? m.led : m.red, 1.66, 1.49, [37.33, i * 6.28, 68 + j * 6.28], 'x', 18)
    }
  box(body, m.metal, [1, 11, 2], [35.3, 0, 88], 0.2)
  wheel(body, m.black, 10, 4, [0, 0, 108])
  wheel(body, m.metal, 6, 4, [0, 0, 111])

  const head = part('head')
  box(head, m.gold, [11, 22, 3.5], [0, 0, 1.9], 0.65)
  box(head, m.gold, [4.2, 34, 8], [-1, 0, 5.5], 0.6)
  const face = outline(
    [
      [-18, 1],
      [18, 1],
      [34, 42],
      [28, 58],
      [-28, 58],
      [-34, 42],
    ],
    [
      [-11, 42, 6.7],
      [11, 42, 6.7],
    ],
  )
  const smile = new T.Path()
  smile.moveTo(-14.5, 20.4)
  smile.bezierCurveTo(-8.5, 8, 8.5, 8, 14.5, 20.4)
  smile.bezierCurveTo(15.4, 22.6, 12.4, 23.2, 11.2, 21.1)
  smile.bezierCurveTo(6.6, 13.2, -6.6, 13.2, -11.2, 21.1)
  smile.bezierCurveTo(-12.4, 23.2, -15.4, 22.6, -14.5, 20.4)
  face.holes.push(smile)
  plate(head, m.gold, face, [2.1, 0, 0], 'x', 4, 0.56)
  // A dark backing keeps the milled openings readable against both studio finishes.
  const backing = face.clone()
  backing.holes.length = 0
  plate(head, m.black, backing, [-1, 0, 4], 'x', 2.4).scale.set(0.89, 0.88, 1)
  for (const s of [-1, 1]) {
    bolt(head, m, [4.2, s * 11, 5.9], 'x', 1, 1.55)
    bolt(head, m, [-2.2, s * 23, 42], 'x', -1, 1.4)
  }

  for (const side of [-1, 1]) {
    const prefix = side > 0 ? 'left' : 'right'
    const leg = part(prefix + '_leg')
    plate(leg, m.red, panel(29, 21, 2), [0, 0, -4.2], 'z', 3)
    for (const x of [-9, 9]) bolt(leg, m, [x, 0, -3], 'z', 1, 1.7)
    for (const x of [-12, 12]) {
      const h: Hole[] = [
        [0, 13, 1.6],
        [0, 4, 1.6],
        [0, -5, 1.6],
      ]
      plate(leg, m.red, panel(19, 60, 1.6, h), [x, 0, -34], 'x', 3)
      for (const z of [-12, -50]) bolt(leg, m, [x > 0 ? 13.6 : -13.6, 0, z], 'x', x > 0 ? 1 : -1, 1.77)
    }
    box(leg, m.darkRed, [22, 3, 42], [0, side * 7.5, -25], 0.5)
    const motor = new T.Group()
    motor.rotation.x = Math.PI
    motor.position.set(0, 0, -67)
    leg.add(motor)
    servo(motor, m, [0, 0, 0])
    wheel(leg, m.metal, 6, 33, [0, 0, -67], 'x')
    const foot = part(prefix + '_sole')
    plate(foot, m.red, panel(67.5, 39.6, 2), [0, side * 4, -10.7], 'z', 4.2, 0.66)
    box(foot, m.rubber, [66.5, 38.5, 2.3], [0, side * 4, -13.82], 0.92)
    for (const x of [-18, 18]) {
      plate(foot, m.red, panel(19, 28, 2), [x, 0, 2.7], 'x', 3.2)
      bolt(foot, m, [x > 0 ? 19.7 : -19.7, 0, 0], 'x', x > 0 ? 1 : -1, 2.3)
      bolt(foot, m, [x > 0 ? 19.7 : -19.7, 0, 10], 'x', x > 0 ? 1 : -1, 1.65)
    }
    for (const x of [-27, 27])
      for (const y of [-10, 10]) bolt(foot, m, [x, y + side * 4, -8.5], 'z', 1, 1.7)
    const arm = part(prefix + '_arm')
    const upper = outline(
      [
        [-9, -40],
        [-10, 4],
        [-6, 9],
        [6, 9],
        [10, 4],
        [8, -40],
        [4, -44],
        [-5, -44],
      ],
      [
        [0, -11, 1.6],
        [0, -21, 1.6],
        [0, -31, 1.6],
      ],
    )
    plate(arm, m.gold, upper, [0, 0, 0], 'y', 3.4, 0.48)
    bolt(arm, m, [0, side * 1.7, 0], 'y', side, 2.56)
    const elbow = new T.Group()
    elbow.position.set(0, 3 * side, -39)
    elbow.rotation.y = -0.22
    arm.add(elbow)
    plate(
      elbow,
      m.gold,
      panel(13, 35, 3.1, [
        [0, -5, 1.45],
        [0, 3, 1.45],
      ]),
      [0, 0, -12],
      'y',
      3,
    )
    wheel(elbow, m.steel, 4.6, 5, [0, 0, 0], 'y')
    bolt(elbow, m, [0, side * 2.6, 0], 'y', side)
    const hook = new T.Shape()
    hook.absarc(0, -34, 9, -0.6, Math.PI + 0.6, false)
    hook.absarc(0, -34, 5.15, Math.PI + 0.62, -0.62, true)
    hook.closePath()
    plate(elbow, m.gold, hook, [0, 0, 0], 'y', 3, 0.32)
  }
}

function quad(part: (name: string) => T.Group, m: Materials, swivel: boolean) {
  const body = part('plate')
  const holes: Hole[] = []
  for (const x of [-79, -67, -55, -43, -31, -19, -7, 7, 19, 31, 43, 55, 67, 79])
    for (const y of [-34, 34]) holes.push([x, y, 1.56])
  for (const y of [-21, 21]) for (const x of [-34, -21, 21, 34]) holes.push([x, y, 1.55])
  for (const x of [-61, 61]) holes.push([x, 0, 4.4])
  const deck = panel(172, 82, 4, holes)
  for (const y of [-17, 17]) {
    const slot = new T.Path()
    slot.moveTo(-7, y - 3)
    slot.lineTo(-7, y + 3)
    slot.lineTo(7, y + 3)
    slot.lineTo(7, y - 3)
    slot.closePath()
    deck.holes.push(slot)
  }
  plate(body, m.blue, deck, [0, 0, 2.8], 'z', 4)
  box(body, m.royal, [81, 58, 9], [0, 0, -5], 1.2)
  box(body, m.black, [60, 37, 12], [0, 0, -14], 1.6)
  for (const fore of [-1, 1]) {
    const x = fore * 61
    const bar = part(fore > 0 ? 'front_bar' : 'rear_bar')
    wheel(body, m.steel, 9, 3, [x, 0, -0.6])
    wheel(body, m.navy, 7, 8, [x, 0, -5])
    if (swivel) {
      box(body, m.navy, [24, 13, 22], [x - fore * 5, 0, 16], 1.2)
      box(body, m.micro, [22, 13.4, 11], [x - fore * 5, 0, 19], 0.66)
      box(body, m.black, [30, 13, 2], [x - fore * 5, 0, 8], 0.6)
    } else {
      wheel(body, m.steel, 6, 1, [x, 0, 5])
      bolt(body, m, [x, 0, 5.6], 'z', 1, 3.2)
    }
    for (const side of [-1, 1]) {
      if (swivel) bolt(body, m, [x + side * 12 - fore * 5, 0, 9], 'z', 1, 1.65)
      for (const sign of [-1, 1]) bolt(body, m, [x + sign * 15, side * 23, 4.75], 'z')
      bolt(body, m, [34 * fore, side * 34, 4.75], 'z')
      const y = side * 55
      servo(bar, m, [0, y, -16], 'y', side)
      plate(bar, m.gold, panel(26, 29, 2.6, [[0, -4, 5]]), [0, 65 * side, -12], 'y', 3)
      wheel(bar, m.plastic, 6, 6, [0, side * 68, -16], 'y')
      for (const k of [-1, 1]) bolt(bar, m, [k * 8, side * 56, 1.6], 'z', 1, 1.7)
      cable(
        bar,
        m,
        [
          [0, 5 * side, -4],
          [12 * fore, 19 * side, -18],
          [17 * fore, 37 * side, -28],
          [0, 51 * side, -20],
        ],
        'x',
      )
      const leg = part((side > 0 ? 'l' : 'r') + (fore > 0 ? 'f' : 'h'))
      const profile = outline(
        [
          [-12, 17],
          [12, 17],
          [19, -1],
          [5, -68],
          [2, -71.6],
          [-2, -71.6],
          [-5, -68],
          [-19, -1],
        ],
        [
          [-6, 10, 1.7],
          [6, 10, 1.7],
          [-9, -5, 1.5],
          [9, -5, 1.5],
          [0, -20, 1.8],
          [0, -29, 1.65],
          [0, -41, 1.65],
          [0, -52, 2.4],
          [0, -62, 1.2],
        ],
      )
      plate(leg, m.red, profile, [0, 0, 0], 'y', 3.3, 0.4)
      for (const z of [3, -5, -13]) bolt(leg, m, [0, side * 1.8, z], 'y', side, z === -5 ? 2.4 : 1.63)
      wheel(leg, m.rubber, 4, 4.4, [0, 0, -68], 'y', 20)
    }
    plate(bar, m.gold, panel(26, 132, 3), [0, 0, -0.2], 'z', 3.5)
    if (swivel)
      cable(body, m, [
        [x - fore * 16, 2, 14],
        [x - fore * 23, 8 * fore, 14],
        [29 * fore, 15 * fore, 9],
        [14 * fore, 15 * fore, 13],
        [2 * fore, 17 * fore, -4],
      ])
    else
      cable(body, m, [
        [x, 10 * fore, -15],
        [x - fore * 12, 16 * fore, -5],
        [22 * fore, 15 * fore, 10],
        [8 * fore, 16 * fore, 11],
        [0, 17 * fore, -9],
      ])
    for (const sign of [-1, 1]) box(body, m.steel, [4.5, 12, 1], [fore * 15, sign * 15, 5.4], 0.45)
  }
  for (const y of [-17, 17]) {
    // Recess the servo leads into black rubber grommets on the deck.
    const seal = panel(17, 9, 1.5)
    const slot = new T.Path()
    slot.moveTo(-6, -2.5).lineTo(-6, 2.5).lineTo(6, 2.5).lineTo(6, -2.5)
    slot.closePath()
    seal.holes.push(slot)
    plate(body, m.rubber, seal, [0, y, 5.2], 'z', 1.3, 0.28)
  }
  const board = new T.Group()
  board.rotation.y = rad
  board.position.z = -25
  body.add(board)
  controller(board, m, 0, 0, 0)
  // Small direction indicator printed at the nose of the deck.
  plate(
    body,
    m.plastic,
    outline([
      [0, -8],
      [9, 0],
      [0, 8],
      [0, 4],
      [4, 0],
      [0, -4],
    ]),
    [72, 0, 5.1],
    'z',
    0.4,
    0,
  )
}

/** Bake hardware details per rigid link and finish instead of drawing each screw separately. */
function batch(link: T.Group) {
  link.updateMatrixWorld(true)
  const byMaterial = new Map<Finish, T.BufferGeometry[]>()
  link.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    geo.applyMatrix4(mesh.matrixWorld)
    geo.deleteAttribute('uv')
    if (!byMaterial.has(mesh.material)) byMaterial.set(mesh.material, [])
    byMaterial.get(mesh.material)!.push(geo)
  })
  link.clear()
  byMaterial.forEach((parts, mat) => {
    const geometry = mergeGeometries(parts)
    parts.forEach((p) => p.dispose())
    if (!geometry) throw new Error('Unable to combine kit hardware.')
    const mesh = new T.Mesh(geometry, mat)
    mesh.castShadow = mesh.receiveShadow = true
    link.add(mesh)
  })
  link.scale.setScalar(0.001)
}

export function buildKit(world: World) {
  const parts = new Map<string, T.Group>()
  const m = finishes()
  const part = (name: string) => {
    if (!world.bodies.includes(name)) throw new Error('Model has no link ' + name)
    const link = new T.Group()
    link.name = name
    parts.set(name, link)
    return link
  }
  if (world.kind === 'biped') biped(part, m)
  else quad(part, m, world.m.nu === 6)
  parts.forEach(batch)
  return parts
}

/** Flush mounting plates for the Panda bases. Fasteners sit in the existing
 * four counterbores on each flange, in the local frame of link0. */
export function armMount() {
  const m = {
    ink: surface(0x303a48, 0.38, 0.38),
    cobalt: surface(0x1554c6, 0.3, 0.3),
    steel: surface(0x939faa, 0.31, 0.69),
    metal: surface(0xe1e4e8, 0.23, 0.84),
    black: surface(0x111620, 0.5),
  }
  const mount = new T.Group()
  plate(mount, m.ink, panel(284, 242, 22), [-40, 0, -1.62], 'z', 3)
  plate(mount, m.steel, panel(278, 236, 20), [-40, 0, -1.36], 'z', 3)
  for (const side of [-1, 1]) {
    bolt(mount, m, [-11, 80 * side, 7.5], 'z', 1, 6.5)
    bolt(mount, m, [-138, 40 * side, 7.5], 'z', 1, 6.5)
    for (const x of [-156, 76]) bolt(mount, m, [x, 96 * side, 0.2], 'z', 1, 5.3)
  }
  box(mount, m.cobalt, [5, 74, 0.5], [93, 0, 0.33])
  batch(mount)
  mount.children.forEach((mesh) => (mesh.castShadow = false))
  return mount
}
