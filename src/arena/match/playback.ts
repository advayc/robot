import type { AthletePose, Point, SportGame } from './contract'

export type Frame = Pick<
  SportGame,
  'ball' | 'contact' | 'ballRotation' | 'netted' | 'players' | 'clock' | 'phase' | 'detail'
>

const mix = (a: number, b: number, f: number) => a + f * (b - a)
export const angle = (a: number, b: number, f: number) =>
  a === b ? a : a + f * Math.atan2(Math.sin(b - a), Math.cos(b - a))

function between(a: Point, b: Point, f: number): Point {
  return { x: mix(a.x, b.x, f), y: mix(a.y, b.y, f), z: mix(a.z, b.z, f) }
}

const targets = [
  'pelvis',
  'rightHand',
  'leftHand',
  'rightElbow',
  'leftElbow',
  'rightFoot',
  'leftFoot',
] as const
const rotations = [
  'lean',
  'roll',
  'torsoYaw',
  'leftFootPitch',
  'rightFootPitch',
  'leftFootRoll',
  'rightFootRoll',
  'leftFootYaw',
  'rightFootYaw',
] as const

function pose(a: AthletePose, b: AthletePose, f: number) {
  // Avoid copying controller internals (e.g. a future interception plan) to replay.
  const p: AthletePose = {
    team: a.team,
    out: a.out,
    pos: between(a.pos, b.pos, f),
    yaw: angle(a.yaw, b.yaw, f),
    crouch: mix(a.crouch, b.crouch, f),
  }
  for (const key of targets) {
    const from = a[key]
    if (from) p[key] = between(from, b[key] ?? from, f)
  }
  for (const key of rotations) {
    const from = a[key]
    if (from !== undefined) p[key] = angle(from, b[key] ?? from, f)
  }
  return p
}

const far = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) > 0.85

// One tick behind the solver, interpolate the targets *before* solving joints.
// A reset must never sweep the ball or athletes across the court in one frame.
export function interpolate(a: Frame, b: Frame, fraction: number): Frame {
  if (fraction >= 1) return b
  if (
    fraction <= 0 ||
    (b.phase === 'Service' && a.phase !== b.phase) ||
    far(a.ball, b.ball) ||
    a.players.some((p, i) => far(p.pos, b.players[i].pos))
  )
    return a
  const impact = b.contact
  const ball = !impact
    ? between(a.ball, b.ball, fraction)
    : fraction < impact.fraction
      ? between(a.ball, impact.position, fraction / impact.fraction)
      : between(impact.position, b.ball, (fraction - impact.fraction) / (1 - impact.fraction))
  return {
    clock: mix(a.clock, b.clock, fraction),
    ball,
    ballRotation:
      a.ballRotation && b.ballRotation
        ? a.ballRotation.clone().slerp(b.ballRotation, fraction)
        : a.ballRotation,
    players: a.players.map((p, i) => pose(p, b.players[i], fraction)),
    netted: a.netted,
    phase: a.phase,
    detail: a.detail,
  }
}

// Store all 120 Hz samples, including the setup pose. A six-second ring lets
// half-speed replay use 60 distinct poses per second on a 60 Hz display.
export class Playback {
  private readonly frames: Frame[] = []
  private next = 0
  get length() {
    return this.frames.length
  }
  presented(lag: number, finished: boolean) {
    return Math.max(0, this.length - (finished ? 1 : 2 - lag))
  }
  clear() {
    this.frames.length = this.next = 0
  }
  record({ ball, contact, ballRotation, netted, clock, players, phase, detail }: Frame) {
    this.frames[this.next] = {
      ball: { x: ball.x, y: ball.y, z: ball.z },
      contact: contact && { fraction: contact.fraction, position: { ...contact.position } },
      ballRotation: ballRotation?.clone(),
      clock,
      phase,
      netted,
      detail,
      players: players.map((p) => pose(p, p, 0)),
    }
    this.next = (this.next + 1) % 721
  }
  sample(position: number) {
    const index = Math.min(this.length - 1, Math.max(0, position))
    const i = (this.next + Math.floor(index)) % this.length
    return interpolate(this.frames[i], this.frames[(i + 1) % this.length], index - Math.floor(index))
  }
}
