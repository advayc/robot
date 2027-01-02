import type { Quaternion } from 'three'

// Court coordinates in metres, +Z up. Player index/order stays fixed per game.
export type Point = { x: number; y: number; z: number }
export type Side = 0 | 1 // Blue, Coral
export interface AthletePose {
  team: Side
  // Centre of stance on floor, z = jump height. G1 scaled to 1.95 m tall.
  // Standing pelvis at pos.z + 1.10; shoulders at +1.46; arm reach 0.73 m.
  pos: Point
  yaw: number // 0 faces +X, pi faces -X
  torsoYaw?: number // absolute facing above the waist, independent of the hips
  crouch: number // 0..1, lowers pelvis and shoulders by 0.32 m
  lean?: number // radians forward, about local Y
  roll?: number // radians about local X, positive tilts to player's right
  pelvis?: Point // explicit world position for dives (roll and lean about pelvis)
  // Optional WORLD targets, centres of palms or boot soles. Otherwise auto stride/guard.
  leftHand?: Point
  rightHand?: Point
  leftElbow?: Point // preferred elbow position in world coordinates
  rightElbow?: Point
  leftFoot?: Point
  rightFoot?: Point
  leftFootPitch?: number // positive toes down, about the sole centre
  rightFootPitch?: number
  leftFootRoll?: number // independent bank while transferring weight into a dive
  rightFootRoll?: number
  leftFootYaw?: number // absolute heading of the shoe, in radians
  rightFootYaw?: number
  out?: boolean // hidden when eliminated
}
export interface SportGame {
  // Court dimensions excluding runoff. For soccer, x=0 goal, -11 penalty spot.
  court: { length: number; width: number; netHeight?: number }
  players: AthletePose[]
  ball: Point
  // Optional impact within the tick ending at this frame. Preserve the
  // reversal during slow motion even when neither endpoint touches the bat.
  contact?: { fraction: number; position: Point }
  ballRotation?: Quaternion // integrated on the simulation clock
  netted?: boolean // only a legal goal can stretch the inside of the net
  radius: number
  score: [number, number]
  readonly decided: boolean // The score is final, even if the last play is still in motion.
  winner: Side | null
  phase: string // short live label, e.g. "Jump serve"
  detail: string // short play-by-play or current point/round information
  clock: number // elapsed simulated seconds
  step(): void // one fixed 1/120 s tick, including between-point resets
}
