import type { Movement } from './movement'
import type { Point, Pose, Robot } from '../sim/physics'

export const names = { biped: 'Biped', quad: 'Quadruped', spot: 'Spot', arms: 'Twin arms' }
export const halfSpan = { biped: 0.46, quad: 0.58, spot: 2.7, arms: 0.32 }
export const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'] as const
export type Color = (typeof colors)[number]
export const skills = [
  'go',
  'face',
  'orbit',
  'between',
  'patrol',
  'home',
  'forward',
  'back',
  'left',
  'right',
  'spin',
  'slideLeft',
  'slideRight',
  'wave',
  'dance',
  'march',
  'tap',
  'tiptoe',
  'bow',
  'sit',
  'stand',
  'shake',
  'pushup',
  'look',
  'pick',
  'place',
  'transfer',
  'stack',
  'sort',
  'open',
  'close',
  'stop',
  'wait',
  'unknown',
  'locate',
  'describe',
  'route',
  'tower',
  'salute',
] as const
export type Skill = (typeof skills)[number]
export type Motor =
  | 'hold'
  | 'walk'
  | 'creep'
  | 'turnL'
  | 'turnR'
  | 'adjustL'
  | 'adjustR'
  | 'trimL'
  | 'trimR'
  | 'curveL'
  | 'curveR'
export interface ObjectPoint extends Point {
  color: Color
  area: number
}
export const orders = ['none', 'nearer', 'farther'] as const
export type Order = (typeof orders)[number]
export interface Decision {
  order: Order
  skill: Skill
  program?: string
  personal?: boolean
  movement?: Movement
  confidence: number
  targets: (ObjectPoint | null)[]
  references: string[]
  objects: ObjectPoint[]
  motor: Motor
  features: Float32Array
  hand: Float32Array
}
export interface Crop extends Point {
  scale: number
}
export interface Observation {
  basic?: boolean
  text: string
  pose: Pose
  robot: Robot
  pixels: Uint8Array
}
export interface Inference {
  hasCue?(robot: Robot, text: string): boolean
  predict(input: Observation): Promise<Decision>
}
export const SIZE = 96
export const palette: Record<Color, string> = {
  red: '#e04036',
  blue: '#2169de',
  green: '#0dac69',
  yellow: '#ffd425',
  purple: '#9357df',
  orange: '#ff821e',
}
export const cubeColors: Color[] = ['red', 'green', 'blue']
export const pads: Color[] = ['yellow', 'purple', 'orange']
export const cube = (p: ObjectPoint) => cubeColors.includes(p.color)

export function layout(robot: Robot, shuffle = false) {
  const S = halfSpan[robot]
  const nav =
    robot === 'biped'
      ? [
          { x: 0.278, y: 0.183 },
          { x: -0.431, y: -0.2 },
          { x: -0.328, y: 0.655 },
          { x: 0.44, y: -0.65 },
        ]
      : robot === 'spot'
        ? [
            { x: 0.61, y: 0.17 },
            { x: -0.61, y: 0.268 },
            { x: -0.239, y: 0.588 },
            { x: 0.43, y: -0.56 },
          ]
        : [
            { x: 0.53, y: 0.2 },
            { x: -0.613, y: 0.207 },
            { x: -0.17, y: 0.586 },
            { x: 0.43, y: -0.56 },
          ]
  const pts =
    robot === 'arms'
      ? [0.145, 0, -0.145].map((y) => ({ x: 0.108, y }))
      : nav.map((p) => ({ x: p.x * S, y: p.y * S }))
  if (shuffle) {
    // Keep colored objects distinct and leave clearance for the gripper jaws.
    for (let i = pts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[pts[j], pts[i]] = [pts[i], pts[j]]
    }
    if (robot !== 'arms') {
      const angle = Math.random() * 2 * Math.PI
      pts.forEach((p, i) => {
        const r = S * (0.44 + Math.random() * 0.32),
          a = angle + (i * Math.PI) / 2 + Math.random() * 0.47
        p.x = Math.cos(a) * r
        p.y = Math.sin(a) * r
      })
    }
  }
  return pts.map((p, i) => ({ ...p, color: (robot === 'arms' ? pads : colors)[i] }))
}
