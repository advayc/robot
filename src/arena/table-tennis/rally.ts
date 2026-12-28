import { Vector3 as V, MathUtils, Euler, Quaternion } from 'three'
import { frame, unit, yaw } from '../match/ik'
import type { AthletePose } from '../match/contract'
import { TABLE } from './contract'
import {
  blade,
  bounce,
  dt,
  edge,
  face,
  fly,
  half,
  hit,
  launch,
  onTable,
  random,
  stroke,
  surface,
  tape,
} from './flight'
import weights from './drive.json'
import { opponent, Umpire, type Player } from './score'

const smooth = MathUtils.smoothstep
const hold = 0.42
const high = 1.015
const grip = 0.15
// Radius from the wrist axis to the centre of the handle in the calibrated
// right-hand grip, scaled with the match G1. Fingers curl around local +Z.
const palmOffset = 1.48 * Math.hypot(0.099, 0.031)
const gripRoll = yaw(-Math.atan2(0.031, 0.099))
const z = new V(0, 0, 1)

type Swing = {
  time: number
  ready: number
  pos: V
  velocity: V
  normal: V
  backhand: boolean
  target: V
  label: string
}

// Players track one incoming ball. Only their predicted swing is scheduled;
// they must still reach the intercept and meet the ball with a moving disk.
class Striker implements AthletePose {
  pos: V
  yaw: number
  crouch = 0.83
  lean = 0.36
  roll = 0
  leftHand = new V()
  rightHand = new V()
  wrist = new Quaternion()
  presenting = 0
  paddle = new V()
  previous = new V()
  normal = new V()
  axis = new V()
  swing?: Swing
  private velocity = new V()
  private base: V
  private side = 0

  constructor(
    readonly team: Player,
    readonly dir: number,
    y: number,
  ) {
    this.yaw = dir === 1 ? 0 : Math.PI
    this.base = new V(-dir * 2.12, 0.08 * dir, 0)
    this.pos = this.base.clone()
    this.pos.y = y
    this.normal.set(dir, 0, 0)
  }

  private shoulder(side: number) {
    return new V(0.004, side * 0.14061, 0.24493)
      .multiplyScalar(1.48)
      .applyEuler(new Euler(this.roll, this.lean, this.yaw, 'ZXY'))
      .add(new V(-0.006, 0, 1.155 - 0.32 * this.crouch).applyAxisAngle(z, this.yaw))
      .add(this.pos)
  }

  move(time: number, service?: V) {
    const { dir, pos, swing: s } = this
    const t = s ? time - s.time : 1
    const wind = smooth(-t, 0, 0.15) * (1 - smooth(-t, 0.15, 0.36))
    const follow = smooth(t, 0, 0.12) * (1 - smooth(t, 0.12, 0.35))
    const weight = smooth(t, -0.34, -0.09) * (1 - smooth(t, 0.07, 0.32))
    const hand = s?.backhand ? 1 : -1
    const goal = s && time > s.ready && t < 0.045 ? s.target : this.base
    const dv = goal.clone().sub(pos).multiplyScalar(9).clampLength(0, 1.92).sub(this.velocity)
    if (!service || time > hold + 0.44) {
      this.velocity.add(dv.clampLength(0, 8.7 * dt))
      pos.addScaledVector(this.velocity, dt)
    }
    this.crouch = 0.82 + 0.14 * wind - 0.19 * follow
    this.lean = 0.33 + 0.075 * weight + 0.055 * wind
    this.roll = -0.13 * hand * weight + this.velocity.y * dir * 0.038
    this.yaw = (dir === 1 ? 0 : Math.PI) + hand * (0.31 * wind - 0.36 * follow)
    this.leftHand.set(0.35 * dir, dir * (0.35 - 0.08 * hand * wind), 1.03 + 0.07 * follow).add(pos)
    if (service) {
      const lift = time - hold
      this.presenting = 1 - smooth(lift, 0, 0.21)
      const y = Math.sin(Math.PI * smooth(lift, 0, 0.13)) * 0.05
      if (this.presenting) {
        const shoulder = this.shoulder(1)
        const arm = new V(service.x - 0.1274 * dir, service.y + 0.0581 * dir, service.z - 0.066 + y).sub(
          shoulder,
        )
        this.leftHand.lerp(arm.addScaledVector(arm, 0.14 / arm.length()).add(shoulder), this.presenting)
      }
    }

    this.previous.copy(this.paddle)
    this.paddle.set(0.5 * dir, -0.09 * dir, 1.035).add(pos)
    if (service)
      this.paddle.lerp(new V(0.33 * dir, -0.38 * dir, 1.04).add(pos), 1 - smooth(time - hold, 0.05, 0.29))
    this.normal.set(dir, 0.6 * dir, 0).normalize()
    if (s) {
      const path = s.pos.clone().addScaledVector(s.velocity, MathUtils.clamp(t, -0.07, 0.085))
      path.y += dir * hand * (wind * 0.14 - follow * 0.21)
      path.z += follow * 0.13 - wind * 0.035
      this.paddle.lerp(path, weight)
      this.normal.lerp(s.normal, weight).normalize()
      this.side += MathUtils.clamp((s.backhand ? 1 : -1) - this.side, -dt * 9, dt * 9)
    }
    // The blade has a fixed grip. Constrain the handle to the reach of the
    // crouched robot. A late shuffle can leave the paddle outside the ball.
    this.axis.set(0, dir * this.side * 0.84, 0.55)
    this.axis.addScaledVector(this.normal, -this.normal.dot(this.axis)).normalize()
    const shoulder = this.shoulder(-1)
    const delta = this.paddle.clone().addScaledVector(this.axis, -grip).sub(shoulder)
    const reach = delta.clone().addScaledVector(this.axis, -delta.dot(this.axis)).normalize()
    this.wrist.copy(frame(reach, unit(this.axis, reach), this.axis)).multiply(gripRoll)
    // The shared IK API takes a palm target 14 cm along the reach. Place
    // that pivot first, then rotate the articulated hand into its grip.
    delta.addScaledVector(reach, -palmOffset).clampLength(0.05, 0.537)
    this.paddle
      .copy(shoulder)
      .add(delta)
      .addScaledVector(reach, palmOffset)
      .addScaledVector(this.axis, grip)
    this.rightHand
      .copy(shoulder)
      .add(delta)
      .addScaledVector(delta, 0.14 / delta.length())
  }
}

// Collision at the plane of the net. A clip can roll over the tape;
// a lower impact is absorbed and falls back on the striker's side.
function cross(p: V, v: V) {
  const oldX = p.x - v.x * dt
  if (p.x * oldX > 0 || !v.x || Math.abs(p.y) > edge + TABLE.netHeight) return false
  const z = p.z - (v.z * p.x) / v.x
  if (z >= tape) return false
  if (z > tape - TABLE.ballRadius) {
    p.z = tape
    v.x *= 0.72
    v.z = Math.max(0.22, v.z * 0.64)
  } else {
    p.x = Math.sign(oldX) * TABLE.ballRadius
    v.x *= -0.09
    v.z = Math.min(0, v.z)
  }
  return true
}

export type Feed = { server: Player; left: Player; seed: number; expedited: boolean }

export class Rally {
  readonly players: [Striker, Striker]
  readonly ball: V
  readonly v = new V()
  readonly ref: Umpire
  readonly origin: V
  private random: () => number
  readonly trace = new Float32Array(18 * 3)
  samples = 0
  private peak = high
  private ticks = 0
  label = 'Ready'
  speed = 0
  get time() {
    return this.ticks * dt
  }

  constructor(
    readonly feed: Feed,
    private model = weights,
  ) {
    const { seed, server, left, expedited } = feed
    this.ref = new Umpire(server, expedited)
    this.random = random(seed)
    const dir = server === left ? 1 : -1
    this.origin = new V(-dir * 1.56, (this.random() - 0.5) * 0.82, high)
    this.ball = this.origin.clone()
    const player = (id: Player) =>
      new Striker(id, id === left ? 1 : -1, id === server ? this.origin.y + 0.04 * dir : 0)
    this.players = [player(0), player(1)]
    this.move()
  }

  private move() {
    for (const player of this.players)
      player.move(this.time, player.team === this.feed.server ? this.origin : undefined)
  }

  private plan(p: Striker, at: V, incoming: V, delay: number, serve: boolean) {
    const { dir } = p
    const r = this.random
    const backhand = !serve && (at.y - p.pos.y) * dir > -0.04
    const target = new V(at.x - 0.54 * dir, at.y + dir * (backhand ? -0.13 : 0.39), 0)
    const reach = target.distanceTo(p.pos)
    const attack = !serve && this.ref.hits >= 2 && r() < 0.44 && reach < 0.76
    let desired: V
    if (serve) {
      desired = new V(dir * (5.05 + r() * 0.85), (r() - 0.5) * 1.7 - at.y * 2.1, -1.18 - 0.36 * r())
    } else {
      const depth = 0.79 + r() * 0.5
      const corner = r() < 0.5 ? -1 : 1
      const aim = corner * (attack ? 0.49 + r() * 0.27 : 0.11 + r() * 0.49)
      const speed = attack ? 8.05 + r() * 1.72 : 5.9 + r() * 1.81
      desired = new V(dir * depth - at.x, aim - at.y, 0)
      const distance = desired.length()
      desired.setLength(speed)
      desired.z = launch(distance, speed, at.z, this.model)
    }
    const { normal, speed } = stroke(incoming, desired)
    const contact = at.clone().addScaledVector(normal, -face)
    // Off-centre, pressured swings have higher angle dispersion.
    const error = serve ? 0.002 : 0.018 + (attack ? 0.013 : 0) + 0.04 * Math.max(0, reach - 0.48)
    normal.y += error * (r() + r() - 1)
    normal.z += error * (r() + r() - 1)
    normal.normalize()
    const brush = new V(0, dir * (backhand ? -0.54 : 0.54), serve ? 0.24 : 0.81)
    const velocity = brush.addScaledVector(normal, speed - brush.dot(normal))
    p.swing = {
      time: this.time + delay,
      ready: this.time + 0.105,
      pos: contact,
      normal,
      velocity,
      target,
      backhand,
      label: serve ? 'Serve' : (backhand ? 'Backhand ' : 'Forehand ') + (attack ? 'drive' : 'return'),
    }
  }

  private prepareServe() {
    this.label = 'Toss'
    this.v.z = 2.29
    const at = this.ball.clone(),
      v = this.v.clone()
    let steps = 0
    do {
      fly(at, v)
      steps++
    } while (at.z > high)
    this.plan(this.players[this.feed.server], at, v, (steps - 1) * dt, true)
  }

  private anticipate() {
    // Roll out the current velocity, including both service bounces. Do
    // not use the planned aim or move the real ball to this forecast.
    const p = this.players[this.ref.next]
    const x = 1.45 + this.random() * 0.28
    const at = this.ball.clone(),
      v = this.v.clone()
    let bounces = 0
    for (let i = 1; i <= 480; i++) {
      fly(at, v)
      cross(at, v)
      if (onTable(at, v)) {
        bounce(at, v)
        bounces++
      }
      if (at.z < surface) break
      if (-p.dir * at.x >= x) {
        if (bounces === (this.ref.hits === 1 ? 2 : 1)) this.plan(p, at, v, i * dt, false)
        break
      }
    }
  }

  private contact(p: Striker) {
    const { ball, v, ref } = this
    const s = p.swing
    if (!s || Math.abs(this.time - s.time) > 0.06) return
    const delta = ball.clone().sub(p.paddle)
    const separation = delta.dot(p.normal)
    const swingSpeed = p.paddle.clone().sub(p.previous).dot(p.normal) / dt
    const closing = swingSpeed - v.dot(p.normal)
    if (closing <= 0 || separation > face + 1e-8 || separation + closing * dt < face - 1e-8) return
    if (delta.lengthSq() - separation * separation > blade * blade) return
    const toss = this.peak - high >= 0.16 && v.z < 0 && ball.z > TABLE.height && -p.dir * ball.x > half
    ref.strike(p.team, toss)
    if (ref.result) return
    hit(v, p.normal, swingSpeed)
    this.speed = v.length()
    this.label = s.label
    this.anticipate()
  }

  step() {
    const { ref, ball, v } = this
    if (ref.result) return
    this.ticks++
    if (this.time < hold) return
    if (this.ticks === Math.ceil(hold / dt)) this.prepareServe()
    this.move()
    fly(ball, v)
    // Sample the observed flight at 120 Hz, independent of the display rate.
    if (this.ticks % 4 === 0) {
      this.trace.copyWithin(3, 0, this.trace.length - 3)
      ball.toArray(this.trace, 0)
      this.samples = Math.min(this.samples + 1, 18)
    }
    if (!ref.hits) this.peak = Math.max(this.peak, ball.z)
    if (cross(ball, v)) ref.net = true
    if (onTable(ball, v)) {
      ref.bounce(ball.x < 0 ? this.feed.left : opponent(this.feed.left))
      bounce(ball, v)
    }
    if (ref.result) return
    if (!ref.hits || ref.legal) this.contact(this.players[ref.hits ? ref.next : ref.server])
    if (
      (!ref.legal && ball.z < surface) ||
      ball.z < TABLE.ballRadius ||
      Math.abs(ball.x) > 2.04 ||
      Math.abs(ball.y) > 2.25
    )
      ref.out()
  }
}
