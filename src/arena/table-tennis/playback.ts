import { MathUtils } from 'three'
import { angle } from '../match/playback'
import { dt } from './flight'
import type { Rally } from './rally'

type Pose = Pick<
  Rally['players'][number],
  | 'team'
  | 'dir'
  | 'pos'
  | 'leftHand'
  | 'rightHand'
  | 'yaw'
  | 'torsoYaw'
  | 'lean'
  | 'roll'
  | 'crouch'
  | 'wrist'
  | 'presenting'
  | 'leftFoot'
  | 'rightFoot'
  | 'leftFootYaw'
  | 'rightFootYaw'
  | 'paddle'
  | 'axis'
  | 'normal'
>
export type PointPose = Pick<Rally, 'ball' | 'samples' | 'trace' | 'feed' | 'resolved'> & {
  players: Pose[]
  time: number
}

function capture({ ball, time, players, trace, samples, feed, resolved }: Rally): PointPose {
  return {
    ball: ball.clone(),
    time,
    trace,
    samples,
    feed,
    resolved,
    players: players.map((p) => ({
      team: p.team,
      dir: p.dir,
      pos: p.pos.clone(),
      leftHand: p.leftHand.clone(),
      rightHand: p.rightHand.clone(),
      yaw: p.yaw,
      torsoYaw: p.torsoYaw,
      lean: p.lean,
      roll: p.roll,
      crouch: p.crouch,
      wrist: p.wrist.clone(),
      presenting: p.presenting,
      leftFoot: p.leftFoot.clone(),
      rightFoot: p.rightFoot.clone(),
      leftFootYaw: p.leftFootYaw,
      rightFootYaw: p.rightFootYaw,
      paddle: p.paddle.clone(),
      axis: p.axis.clone(),
      normal: p.normal.clone(),
    })),
  }
}

// A replay can have the same feed as the live point. Never blend across
// different rally instances. Leave the contact and scoring states owned by the 480 Hz solver.
export class PointPlayback {
  private source?: Rally
  private previous?: PointPose
  remember(rally: Rally) {
    this.source = rally
    this.previous = capture(rally)
  }
  sample(rally: Rally, fraction: number): PointPose {
    const prev = this.previous
    if (
      !prev ||
      this.source !== rally ||
      rally.time - prev.time > 1.01 * dt ||
      prev.resolved !== rally.resolved ||
      fraction >= 1 ||
      prev.time >= rally.time
    )
      return rally
    const next = capture(rally)
    next.time = MathUtils.lerp(prev.time, rally.time, fraction)
    next.ball.lerp(prev.ball, 1 - fraction)
    next.players.forEach((p, i) => {
      const a = prev.players[i]
      for (const k of ['pos', 'leftHand', 'rightHand', 'paddle', 'leftFoot', 'rightFoot'] as const)
        p[k].lerp(a[k], 1 - fraction)
      for (const k of ['lean', 'roll', 'crouch', 'presenting'] as const)
        p[k] = MathUtils.lerp(a[k], p[k], fraction)
      p.yaw = angle(a.yaw, p.yaw, fraction)
      p.torsoYaw = angle(a.torsoYaw, p.torsoYaw, fraction)
      p.wrist.slerp(a.wrist, 1 - fraction)
      p.normal.lerp(a.normal, 1 - fraction).normalize()
      p.axis.lerp(a.axis, 1 - fraction)
      p.axis.addScaledVector(p.normal, -p.normal.dot(p.axis)).normalize()
    })
    return next
  }
}
