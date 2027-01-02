import { loadExact, type ColdState, type RenderMeta } from '../table-tennis/contract'
import type { Service } from './match'
export { loadExact, type RenderMeta }
export type Drill = 'rally' | 'serve' | 'drive' | 'lift' | 'backhand' | 'clear' | 'drop' | 'smash' | 'net'
export type Policy = { yaw: number; pitch: number; power: number }
export const ASSETS = {
  rally: '5e26cb48bc5958d8f69d151fe63585962e17e7ea495fb3a997104dc4f42ab61b',
  xml: '548b0ba156d122a7874f09e089d95e9e49152a96ad0e5861b13e840a770b66f2',
  contract: '7937936398cee9a35a17597cd0764c60098aeb0f84e868f01e308ad2a8589c4f',
  actor: '2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28',
} as const
export type Case = {
  index: number | 'nominal'
  movingGripQualified: true
  initialMeasuredMovingGripState: ColdState
  coldShuttleQpos: number[]
  coldShuttleQvel: number[]
  activeParams: number[]
  passiveParams: number[]
}
export type Contract = {
  modelSha256: string
  actorSha256: string
  materialReportSha256: string
  actorJointNames: string[]
  defaultJointPos: number[]
  actionScale: number[]
  physicsDt: number
  actorControlPeriod: number
  episodeSeconds: number
  seed: number
  nominal: Case
  cases: Case[]
}
export type Result = {
  hit: boolean
  active: boolean
  incoming: number | null
  outgoing: number | null
  legal: boolean
  recovered: boolean
  retained: boolean
  energy: boolean
  netHit: boolean
  normalCOR: number | null
  episodes: number
  landing: number[] | null
}
export type Pose = {
  bodyPos: Float64Array
  bodyQuat: Float64Array
  geomPos: Float64Array
  geomMat: Float64Array
}
export type Frame = Pose & {
  time: number
  wallSeconds: number
  opponent?: Pose
  drill?: Drill
  point?: {
    stroke: string
    airborne?: boolean
    player: number
    speed: number
    winner: number | null
    reason: string
  }
  result: Result
  finished: boolean
}
export type WorkerReply =
  | { type: 'ready'; meta: RenderMeta; labels: string[] }
  | { type: 'frame'; attempt: number; frame: Frame }
  | { type: 'forehand-error'; attempt: number; restart: boolean; message: string }
  | {
      type: 'status'
      attempt: number
      state: 'ready' | 'running' | 'paused' | 'finished'
      message: string
    }
  | { type: 'error'; message: string }
export type WorkerCommand =
  | { type: 'init'; service?: Service }
  | { type: 'pause' | 'resume' }
  | {
      type: 'reset' | 'start'
      attempt: number
      index: number
      passive: boolean
      slow: boolean
      drill?: Drill
      service?: Service
      seed?: number
      policy?: Policy
    }
const finite = (v: unknown, size: number): v is number[] =>
  Array.isArray(v) && v.length === size && v.every((x) => typeof x === 'number' && Number.isFinite(x))
export function validateContract(c: Contract): Case[] {
  if (
    c.modelSha256 !== ASSETS.xml ||
    c.actorSha256 !== ASSETS.actor ||
    c.physicsDt !== 0.0005 ||
    c.actorControlPeriod !== 0.02 ||
    c.episodeSeconds !== 3 ||
    c.seed !== 245617 ||
    c.actorJointNames?.length !== 29 ||
    new Set(c.actorJointNames).size !== 29 ||
    !finite(c.defaultJointPos, 29) ||
    !finite(c.actionScale, 29) ||
    c.cases?.length !== 12 ||
    c.nominal.index !== 'nominal'
  )
    throw Error('Invalid actual side-on contract')
  const cases = [c.nominal, ...c.cases]
  for (const [i, k] of cases.entries()) {
    const s = k.initialMeasuredMovingGripState
    if (
      !k.movingGripQualified ||
      (i > 0 && k.index !== i - 1) ||
      !s?.gripQualified ||
      !finite(s.qpos, 57) ||
      !finite(s.qvel, 55) ||
      !finite(s.ctrl, 43) ||
      !finite(s.prior, 29) ||
      Object.keys(s.fingerTargets ?? {}).length !== 14 ||
      !Object.values(s.fingerTargets).every(Number.isFinite) ||
      !finite(k.coldShuttleQpos, 7) ||
      !finite(k.coldShuttleQvel, 6) ||
      !finite(k.activeParams, 10) ||
      !finite(k.passiveParams, 7)
    )
      throw Error('Missing physically measured moving grip or cold incoming feed')
  }
  return cases
}
export const emptyResult = (): Result => ({
  hit: false,
  active: false,
  incoming: null,
  outgoing: null,
  legal: false,
  recovered: false,
  retained: false,
  energy: false,
  netHit: false,
  normalCOR: null,
  episodes: 0,
  landing: null,
})
