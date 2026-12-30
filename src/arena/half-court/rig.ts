import {
  chain,
  frame,
  placeArm,
  shoulderMount,
  solveArm,
  steerArm,
  straightWrist,
  wristAngles,
  unit,
  pitch,
  yaw,
} from '../match/ik'
import * as T from 'three'
import { ease, type Player } from './game'
import { Footwork } from './footwork'
import { raisedHand } from './defense'

const V = T.Vector3,
  up = new V(0, 0, 1),
  Y = new V(0, 1, 0)
const scale = 1.61
// The mesh has local +X along the fingers and local +Y into the right palm.
// Measure the ball centre in this frame, then solve back to the wrist pivot.
function handPose(fingers: T.Vector3, inward: T.Vector3, side = -1) {
  fingers.normalize()
  inward.addScaledVector(fingers, -fingers.dot(inward)).normalize().multiplyScalar(-side)
  return frame(fingers, inward, unit(fingers, inward))
}
const grips = [-1, 1].map((side) =>
  handPose(new V(0.92, -0.29 * side, -0.25), new V(0.16, -0.87 * side, 0.47), side),
)
const contest = [-1, 1].map((side) => handPose(new V(0.085, 0, 1), new V(1, 0, -0.085), side))
const contestPalm = new V(0.171, 0, 0).applyQuaternion(contest[0])
const over = [-1, 1].map((side) =>
  handPose(new V(1, -side * 0.16, -0.26), new V(0.1, -side * 0.08, -1), side),
)
const pocket = handPose(new V(0.46, 0.84, 0.2), new V(0.34, -0.05, 1))
const set = handPose(new V(-0.53, 0.13, 0.87), new V(0.84, 0.11, 0.52))
const push = handPose(new V(-0.08, 0.04, 1), new V(1, 0.04, 0.08))
const finish = handPose(new V(0.96, 0, -0.25), new V(-0.25, 0, -0.96))
const tipIn = handPose(new V(0.79, -0.02, 0.58), new V(0.55, 0.15, -0.75))
const passPalms = [-1, 1].map((side) =>
  handPose(new V(0.94, 0.29 * side, 0.09), new V(0.25, -0.91 * side, -0.31), side),
)
const dunk = handPose(new V(0.4, 0.25, 0.9), new V(0.85, 0.33, -0.43))
const guide = handPose(new V(0.35, 0.11, 1), new V(-0.1, -1, 0.07), 1)
const tucked = [-1, 1].map((side) => handPose(new V(0.13, -0.07 * side, 1), new V(0, -side, -0.07), side))
const armLength = (0.1845 + 0.18428) * scale
const palmOffset = (side: number) => new V(0.162, -0.134 * side, 0)

// A distant ball pulls contact toward the fingers. Find the smallest palm
// rotation that places the wrist inside the shoulder's reach sphere.
function seatPalm(palm: T.Quaternion, side: number, delta: T.Vector3) {
  const finger = palmOffset(side).applyQuaternion(palm)
  const d = delta.length()
  const offset = finger.length()
  if (d < armLength - offset) return
  const cone = (d * d + offset * offset - (armLength - 0.005) ** 2) / (2 * d * offset)
  const axis = delta.divideScalar(d)
  finger.divideScalar(offset)
  const dot = axis.dot(finger)
  if (dot >= cone) return
  const tilt = Math.acos(Math.min(1, Math.max(-1, dot))) - Math.acos(Math.min(1, cone))
  palm.premultiply(new T.Quaternion().setFromAxisAngle(unit(finger, axis), Math.min(1.03, tilt)))
}

export class Athlete {
  group = new T.Group()
  links = new Map<string, T.Group>()
  private steps = new Footwork()
  private flex = 0
  private stance = 0
  private height = 0
  private dribbleLean = 0
  private handling = 0
  private catchTurn = 0
  private closeoutSide = -1
  private lastJump = 0
  private lastPlayerId = -1
  private lastTime = -1
  private twist = [0, 0]
  constructor(parts: Map<string, T.Group>) {
    for (const [name, original] of parts) {
      const link = original.clone(true)
      link.scale.setScalar(scale)
      this.group.add(link)
      this.links.set(name, link)
    }
  }
  private place(name: string, p: T.Vector3, q: T.Quaternion) {
    const g = this.links.get(name)!
    g.position.copy(p)
    g.quaternion.copy(q)
  }
  pose(p: Player, clock: number, ball?: T.Vector3) {
    this.group.position.copy(p.pos)
    this.group.rotation.z = p.yaw
    const dt = clock - this.lastTime
    // Interpolation produces a fresh pose snapshot on every frame. A slot
    // keeps its gait and joint history until the game or replay clock resets.
    const fresh = p.id !== this.lastPlayerId || clock === 0 || dt < 0 || dt > 0.12
    if (!fresh && dt === 0) return
    this.lastPlayerId = p.id
    this.lastTime = clock
    const rise = fresh ? 0 : p.jump - this.lastJump
    this.lastJump = p.jump
    const { feet, pace, guard, gait, turn, travel, slide } = this.steps.step(
      p,
      fresh ? 0 : dt,
      fresh,
      ball,
    )
    const sway = Math.sin(clock * 3 + p.id * 2)
    const fade = (previous: number, target: number, rate: number) =>
      fresh ? target : previous + Math.max(-dt * rate, Math.min(dt * rate, target - previous))
    // Show a high hand on the ball side. Keep the other arm across the
    // passing lane. A small dead band avoids switching on a straight dribble.
    if (ball && p.closeout > 0.01) {
      const across = (ball.y - p.pos.y) * Math.cos(p.yaw) - (ball.x - p.pos.x) * Math.sin(p.yaw)
      if (Math.abs(across) > 0.12) this.closeoutSide = fade(this.closeoutSide, Math.sign(across), 9)
    } else this.closeoutSide = -1
    // A rebound can become a dribble in one tick. Give the palms time to
    // turn over and carry the weight through the landing.
    this.handling = fade(this.handling, p.dribble, 8.75)
    this.catchTurn = fade(this.catchTurn, Math.max(-1, Math.min(1, p.openSide)) * p.receiving, 6)
    const hand = p.hand.clone().sub(p.pos).applyAxisAngle(up, -p.yaw)
    this.dribbleLean = fade(
      this.dribbleLean,
      p.reach * (1 - p.board) * ease((1.21 + p.jump - hand.z) / 0.53),
      7.2,
    )
    const low = this.dribbleLean
    // When turning out of traffic, a live bounce can cross the midline.
    // Let the near hand receive it and follow it back to the other side.
    const cross = this.handling * ease((hand.y + 0.13) / 0.34)
    // A bounce can return behind the hip during an accelerating drive.
    // Take the shoulder back with it, or lean over a long forward bounce.
    const scoop = this.handling * low * Math.max(-1, Math.min(1, (hand.x - 0.31) / 0.29))
    const pressure = Math.max(0.43 * p.passLoad, 0.35 * p.receiving)
    const rate = p.vertical > 0 || p.lift ? 14 : 8.2
    const stretch = this.handling * ease((hand.x - 0.42) / 0.26)
    // Reserve a deeper reach for a live pickup below the hip. On a
    // routine waist-high bounce the elbow and wrist do most of the work.
    const pickup = p.reach * (1 - p.board) * ease((1.18 + p.jump - hand.z) / 0.38)
    const twoHands = low * (1 - this.handling)
    // A crossover or a bounce behind the hip needs a lower shoulder
    // for the hand transfer. Stay taller on a straight drive.
    const transfer = this.handling * Math.max(cross, ease((0.24 - hand.x) / 0.27))
    const depth = (1 - 0.69 * this.handling + Math.max(0.36 * stretch, 0.22 * transfer)) * pickup
    this.flex = fade(this.flex, Math.max(p.bend, p.landingBend, pressure, depth), rate)
    const wristLimit = dt * 16.5
    const accelerating = p.passLoad > 0 || p.lift > 0 || p.runningGather > 0 || p.board > 0
    const swingLimit = dt * (accelerating ? 26 : 16.5)
    const moving = pace * (1 - p.lift) * (1 - p.contest) * (1 - p.board)
    // Lateral shuffles keep a low base and open hands. Save the full
    // counter-swing for forward sprints.
    const counter = gait * (1 - 0.83 * slide)
    // During a cut the support force tilts toward the new path. Let the
    // knees absorb braking while the chest rotates independently to track
    // the play. Blend out as a planted or jumping hand takes priority.
    const free = 1 - Math.max(p.lift, p.receiving, p.board, p.contest, p.passLoad, p.drive)
    const load = p.acceleration
      .clone()
      .applyAxisAngle(up, -p.yaw)
      .multiplyScalar((free * (1 - twoHands)) / 9.81)
      .clampLength(0, 1)
    const brake = Math.max(0, -load.dot(travel))
    // Motion, guarding and braking describe the same supporting legs.
    // Blend their depth requirements instead of stacking three squats.
    const airborne = p.jump > 0
    const ready = 0.023 + 0.042 * guard + 0.017 * slide
    const stride = 0.021 + 0.044 * moving + 0.026 * brake
    const control = 0.083 * this.handling
    const stance = airborne ? 0.014 : Math.max(ready, stride, control) * (1 - 0.65 * p.lift)
    this.stance = fresh ? stance : this.stance + (stance - this.stance) * (1 - Math.exp(-14 * dt))
    const crouch = this.stance + 0.211 * this.flex
    const hip = new V(
      -0.017 +
        0.029 * p.lift -
        0.087 * this.flex -
        0.022 * guard +
        0.055 * p.passFollow +
        0.061 * low +
        0.033 * load.x +
        0.079 * scoop,
      -0.026 * gait +
        0.012 * sway +
        0.055 * this.catchTurn -
        0.042 * low * (1 - 2 * cross) +
        0.044 * load.y,
      1.265 - crouch + p.jump + 0.003 * sway - 0.017 * moving * (2 * gait * gait - 1),
    )
    const base = yaw(turn + 0.132 * gait + 0.14 * p.drive + 0.18 * this.catchTurn)
    // Keep a soft knee through weight transfer. Only the support leg
    // should determine body height when the other leg is in recovery.
    const desired = hip.z
    for (const [i, { foot }] of feet.entries()) {
      const root = new V(0, (i ? 1 : -1) * 0.11645 * scale, 0).applyQuaternion(base).add(hip)
      const span = Math.hypot(root.x - foot.x, root.y - foot.y)
      const length = (0.306 + 0.31757) * scale - 0.012
      const ceiling = 0.13317 * scale + foot.z + Math.sqrt(Math.max(0, length * length - span * span))
      hip.z = Math.max(desired - 0.09, Math.min(hip.z, ceiling))
    }
    // The leg-reach ceiling rises rapidly at toe-off. Bound the return
    // to stance separately from ballistic motion and active takeoff.
    this.height = fade(this.height, hip.z - p.jump, p.vertical > 0 || p.landing || p.bend ? 4.2 : 1.15)
    hip.z = this.height + p.jump
    // Let momentum carry the hips through the basket while keeping the
    // visor back from the front iron until the player is below it.
    const recoil = p.dunk * p.lift * (0.066 + 0.237 * p.follow)
    const overhead = p.board * ease((hand.z - p.jump - 1.57) / 0.43)
    const tuck = ease((p.reach - p.board) / 0.2) * ease(p.board / 0.2)
    const lean = Math.max(-0.25, Math.min(0.25, 0.56 * hand.x)) * overhead * (1 - tuck) - 0.055 * tuck
    const tilt = Math.max(-0.21, Math.min(0.21, 0.58 * hand.y)) * overhead
    const spine = yaw(
      (0.36 * turn - 0.16 * gait) * (1 - p.board) -
        0.14 * this.handling -
        0.14 * p.lift +
        0.51 * this.catchTurn,
    )
      .multiply(
        new T.Quaternion().setFromAxisAngle(
          new V(1, 0, 0),
          -0.07 * moving * travel.y -
            0.192 * load.y -
            tilt +
            0.221 * low * (this.handling - 2 * cross) -
            0.053 * p.drive,
        ),
      )
      .multiply(
        pitch(
          0.055 +
            0.124 * moving * travel.x +
            0.132 * load.x +
            0.122 * guard +
            0.276 * this.flex +
            0.151 * low +
            0.115 * twoHands +
            0.09 * this.handling +
            0.212 * scoop +
            0.09 * p.passFollow -
            0.094 * p.lift +
            0.01 * sway -
            recoil -
            0.08 * p.board +
            lean,
        ),
      )
    const waist = hip.clone().add(new V(-0.006, 0, 0.071))
    this.place('pelvis', hip, base)
    this.place('waist_yaw_link', hip, spine)
    this.place('waist_roll_link', waist, spine)
    this.place('torso_link', waist, spine)
    for (const side of [-1, 1]) {
      const right = side < 0
      const index = right ? 0 : 1
      const prefix = right ? 'right_' : 'left_'
      const put = (name: string, pos: T.Vector3, rot: T.Quaternion) =>
        this.place(prefix + name + '_link', pos, rot)
      const limb = (x: number, y: number, z: number) => new V(x, y * side, z)
      const socket = hip
        .clone()
        .add(limb(0, 0.06445, -0.1027).multiplyScalar(scale).applyQuaternion(base))
      const thigh = socket
        .clone()
        .add(limb(0, 0.052, -0.03047).multiplyScalar(scale).applyQuaternion(base))
      const { foot, yaw: heading, toe } = feet[index]
      const shoeQ = yaw(heading).multiply(pitch(toe))
      const poleKnee = limb(1, 0.115 + 0.13 * guard, 0).applyQuaternion(base)
      const [knee, ankle] = chain(thigh, foot, poleKnee, 0.306 * scale, 0.31757 * scale)
      const top = thigh.clone().sub(knee).normalize(),
        bottom = knee.clone().sub(ankle).normalize()
      const hinge = unit(top, bottom)
      const thighQ = frame(unit(hinge, top), hinge, top)
      const shinQ = frame(unit(hinge, bottom), hinge, bottom)
      put('hip_pitch', socket, base)
      const hipQ = thighQ.clone().multiply(pitch(-0.1749))
      put('hip_roll', thigh, hipQ)
      put(
        'hip_yaw',
        thigh.clone().add(limb(0.025, 0.00215, -0.12412).multiplyScalar(scale).applyQuaternion(hipQ)),
        hipQ,
      )
      put('knee', knee, shinQ)
      put('ankle_pitch', ankle.clone().add(new V(0, 0, 0.01756 * scale).applyQuaternion(shoeQ)), shoeQ)
      put('ankle_roll', ankle, shoeQ)

      const mount = shoulderMount(waist, spine, scale, side)
      const { shoulder } = mount
      const idle = limb(
        0.16 + 0.16 * guard + 0.084 * moving + 0.28 * counter * side,
        0.058 + 0.196 * guard + 0.092 * slide + 0.016 * side * sway,
        -0.483 + 0.215 * guard + 0.206 * moving + 0.15 * side * counter + 0.015 * sway,
      )
      if (!right) idle.lerp(new V(0.271 - 0.115 * gait, 0.156, -0.186 - 0.097 * gait), this.handling)
      const upHand = (1 + side * this.closeoutSide) / 2
      idle.lerp(limb(0.22 + 0.1 * upHand, 0.45 - 0.395 * upHand, -0.055 + 0.405 * upHand), p.closeout)
      const raised = !p.blockSide || p.blockSide === side
      idle.lerp(raised ? limb(0.16, 0.02, 0.548) : limb(0.23, 0.29, 0.25), p.contest)
      idle.lerp(limb(0.18, 0.035, 0.52), p.board)
      idle.add(shoulder)
      // The defender's collision sphere is centred over the finger bases.
      const block = raised ? ease((p.contest - 0.28) / 0.47) : 0
      if (block) idle.lerp(new V(...raisedHand(p, side)).sub(contestPalm), block)
      const lift = right ? p.lift : 0.52 * p.lift
      const reach =
        p.reach *
        (right ? 1 - ease((cross - 0.52) / 0.48) : 1 - this.handling + Math.min(this.handling, 2 * cross))
      const aim = hand.clone()
      // Release the guide hand at the catch point as the ball crosses to
      // the dribbling side. Chasing it pulls the elbow through the jersey.
      if (!right && p.receiving && this.handling) aim.y = Math.max(aim.y, -0.08)
      const palm = grips[index].clone().slerp(tucked[index], ease((0.38 - aim.x) / 0.16))
      // Once the arms start relaxing, never seek the old release point.
      const follow = p.follow > 0 && p.reach < 1 ? 1 : p.follow
      const peel = Math.max(follow, ease((p.lift - 0.62) / 0.26))
      if (right) {
        // Lift through the pocket with the elbow tucked, under the ball.
        // Roll onto the fingertips on the last part of the extension.
        palm
          .slerp(pocket, ease(p.lift / 0.29))
          .slerp(set, ease((p.lift - 0.24) / 0.44))
          .slerp(push, ease((p.lift - 0.77) / 0.23) * ease((aim.x - 0.35) / 0.12) * (1 - p.drive))
          .slerp(dunk, p.dunk)
          .slerp(pitch(p.dribbleWrist).multiply(over[index]), this.handling)
      } else
        palm
          .slerp(guide, ease((p.lift - 0.16) / 0.59))
          .slerp(pitch(p.dribbleWrist).multiply(over[index]), cross)
      if (overhead) {
        const fingers = aim
          .clone()
          .sub(shoulder)
          .add(limb(0, 0.134, 0))
        palm.slerp(handPose(fingers, limb(0, -1, 0.07), side), overhead)
      }
      const previous = this.links.get(prefix + 'wrist_yaw_link')!
      const letGo = right ? follow : peel
      if (reach && !letGo) seatPalm(palm, side, aim.clone().sub(shoulder))
      if (p.passFollow) palm.slerp(passPalms[index], p.passFollow)
      if (!fresh) palm.copy(previous.quaternion.clone().rotateTowards(palm, wristLimit))
      const grip = aim.sub(palmOffset(side).applyQuaternion(palm))
      if (p.passFollow) {
        const thrust = shoulder.clone().add(limb(0.563, -0.043, 0.061))
        grip.lerp(thrust, p.passFollow)
      }
      if (right) {
        const end = new V(0.345, 0.028, 0.474).lerp(new V(0.377, -0.095, 0.395), p.dunk)
        grip.lerp(shoulder.clone().add(end), follow)
        palm.slerp(finish.clone().slerp(tipIn, p.dunk), follow)
      } else {
        const freeArm = new V(0.355, -0.035, 0.272).lerp(new V(0.054, 0.31, -0.207), p.dunk)
        grip.lerp(shoulder.clone().add(freeArm), peel)
      }
      const wrist = idle.lerp(grip, reach)
      // Avoid a fully folded elbow as a loose rebound passes the shoulder.
      wrist.x = Math.max(
        wrist.x,
        shoulder.x + 0.099 - 0.46 * overhead - 0.082 * block - 0.23 * low - 0.29 * this.handling,
      )
      if (!fresh) {
        // A shot-blocker's arm travels up with the body. Limit the reach
        // relative to that motion so the palm doesn't lag behind the block.
        const start = block
          ? previous.position.clone().setZ(previous.position.z + rise)
          : previous.position
        wrist
          .sub(start)
          .clampLength(0, dt * (reach < 1 && !p.board ? 6.85 : 11))
          .add(start)
      }
      // Rotate the bend plane with the forearm. A fixed downward pole
      // crosses the reach axis on an overhead dunk and flips the elbow.
      // Open the far elbow so a cross-body catch clears the torso.
      const open = Math.max(0, this.catchTurn * side)
      const pole = unit(Y, wrist.clone().sub(shoulder)).add(
        limb(0, 0.35 - 0.24 * lift + open + 0.22 * p.receiving, 0),
      )
      const arm = solveArm(shoulder, wrist, pole, scale, side, straightWrist)
      const high = Math.max(block, upHand * p.closeout * (1 - p.contest))
      const target = arm.lowerQ.clone().slerp(palm, reach).slerp(contest[index], high)
      const roll = fresh ? target : previous.quaternion.clone().rotateTowards(target, wristLimit)
      if (!fresh) {
        steerArm(
          arm,
          this.links.get(prefix + 'shoulder_yaw_link')!.quaternion,
          this.links.get(prefix + 'elbow_link')!.quaternion,
          swingLimit,
        )
      }
      // The ball model prescribes a straight elbow-to-wrist length.
      // Roll the forearm cuff into the grip without shortening that span.
      arm.twist = this.twist[index] = fade(this.twist[index], wristAngles(arm.lowerQ, roll).twist, 10)
      placeArm(put, mount, arm, scale, side, roll, 0.18428 * scale)
    }
  }
}
