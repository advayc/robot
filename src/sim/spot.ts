import { clamp, ease } from './physics'
const L1 = Math.hypot(0.025, 0.32)
const L2 = 0.3365
const offset = Math.atan2(0.025, 0.32)
const acos = (x: number) => Math.acos(clamp(x, -1, 1))
const period = 0.42
const stance = 0.59

/** Invert a Spot leg, including its lateral hip offset and non-collinear upper link. */
function leg(q: Float64Array, i: number, x: number, y: number, down: number) {
  const lateral = i % 2 === 0 ? 0.1108 : -0.1108
  const r = Math.sqrt(down * down + y * y - lateral * lateral)
  const d = Math.hypot(r, x)
  const a = Math.atan2(y, down) - Math.atan2(lateral, r)
  q[3 * i] = a
  q[3 * i + 1] = Math.atan2(-x, r) + acos((d * d + L1 * L1 - L2 * L2) / (2 * d * L1)) + offset
  q[3 * i + 2] = -acos((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2)) - offset
}

export function trot(q: Float64Array, t: number, vx: number, vy: number, omega: number, strength = 1) {
  // Offset the stance bias measured with the compliant foot pads.
  vx += 0.098 * strength
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const fore = i < 2 ? 1 : -1
    const p = (t / period + (side === fore ? 0 : 0.5)) % 1
    const f = clamp((p - stance) / (1 - stance), 0, 1)
    const slide = (p < stance ? 0.5 - p / stance : ease(f) - 0.5) * stance * period
    const lift = 0.084 * Math.sin(Math.PI * f) ** 2
    leg(
      q,
      i,
      -0.022 + slide * (vx - omega * side * 0.166),
      side * 0.1108 + slide * (vy + omega * fore * 0.298),
      0.432 - lift * strength,
    )
  }
}

// Foot centers at the home angles (hip 1.04, knee -1.8). Start and end at
// this stance so an alternating sequence can transfer weight continuously.
const homeUpper = 1.04 - offset
const homeLower = 1.04 - 1.8
const homeX = -L1 * Math.sin(homeUpper) - L2 * Math.sin(homeLower)
const homeDown = L1 * Math.cos(homeUpper) + L2 * Math.cos(homeLower)

export function spotTap(q: Float64Array, side: number, fore: number, shift: number, lift: number) {
  for (let i = 0; i < 4; i++) {
    const left = i % 2 === 0 ? 1 : -1
    const raised = left === side && (i < 2 ? 1 : -1) === fore ? lift : 0
    leg(
      q,
      i,
      homeX + fore * (0.08 * shift + 0.055 * raised),
      left * 0.1108 + side * 0.06 * shift,
      homeDown - 0.13 * raised,
    )
  }
}

export function spotLean(q: Float64Array, side: number, amount: number) {
  for (let i = 0; i < 4; i++) {
    const left = i % 2 === 0 ? 1 : -1
    leg(q, i, homeX, left * 0.1108 - side * amount * 0.03, homeDown - left * side * amount * 0.018)
  }
}

export function spotStretch(q: Float64Array, front: number, rear: number) {
  for (let i = 0; i < 4; i++) {
    const lean = i < 2 ? front : rear
    const brace = i < 2 ? rear : front
    leg(
      q,
      i,
      homeX + (i < 2 ? 1 : -1) * (0.08 * lean + 0.02 * brace),
      i % 2 === 0 ? 0.1108 : -0.1108,
      homeDown - 0.12 * lean + 0.035 * brace,
    )
  }
}

/** Quasi-static posture targets, with a weight shift before taking a paw off the floor. */
export function spotPose(
  kind: 'bow' | 'sit' | 'crouch' | 'shake' | 'wave' | 'look' | 'dance' | 'inspect' | 'pushup',
  f: number,
  side = 1,
) {
  const q = new Float64Array(12)
  const s = Math.sin(2 * Math.PI * f)
  for (let i = 0; i < 4; i++) {
    const fore = i < 2 ? 1 : -1,
      left = i % 2 === 0 ? 1 : -1
    let x = -0.022,
      y = left * 0.1108,
      z = 0.432
    if (kind === 'crouch') {
      x = homeX
      z = 0.19
    } else if (kind === 'sit') {
      z = fore === 1 ? 0.35 : 0.205
      x += 0.058
    } else if (kind === 'bow') {
      z = fore === 1 ? 0.245 : 0.445
      x += fore === 1 ? 0.095 : 0.035
    } else if (kind === 'inspect') {
      // Sweep the forequarters over the target while the rear feet brace.
      const lean = Math.sin(Math.PI * f) ** 2
      z -= lean * (fore === 1 ? 0.134 : 0.015)
      x += lean * (fore === 1 ? 0.07 : -0.014)
      y -= fore * 0.063 * s * lean
    } else if (kind === 'pushup') {
      z -= 0.16 * Math.sin(Math.PI * f) ** 2
    } else if (kind === 'look') {
      y -= fore * s * 0.062
      x += left * s * 0.029
      z += fore * s * 0.013
    } else if (kind === 'dance') {
      y += 0.064 * s
      z -= 0.04 * (1 - Math.cos(f * Math.PI * 4)) + 0.023 * s * left
    } else if (kind === 'shake' || kind === 'wave') {
      x += 0.075
      y += side * 0.08
      if (fore === 1 && left === side) {
        const power = ease(clamp((0.5 - Math.abs(0.5 - f)) * 4, 0, 1))
        if (kind === 'wave') {
          x += power * 0.17
          y += power * side * 0.084 * Math.sin(6 * Math.PI * f)
          z -= power * 0.21
        } else {
          x += power * (0.22 + 0.035 * Math.sin(4 * Math.PI * f))
          z -= power * (0.205 + 0.034 * Math.sin(6 * Math.PI * f))
        }
      }
    }
    leg(q, i, x, y, z)
  }
  return q
}
