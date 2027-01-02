import { courtDownload } from '../download.ts'

/** Exact measured physical cold setup and immutable research case bank. */
export const TABLE = {
  length: 2.74,
  width: 1.525,
  height: 0.76,
  centerY: 2.2,
  netHeight: 0.1525,
  ballRadius: 0.02,
  ballMass: 0.0027,
  physicsDt: 0.00025,
  policyDt: 0.02,
  gravity: -9.81,
  seconds: 3,
} as const
export const TABLE_ASSETS = {
  xml: 'ef2a5b93c489ac5796b95c98c5c011b868678aa8516119f107bfff5f560fc56e',
  nominal: '5da28b0cf72b9e8dcb45ea8ede5df7376508dfc4f7d76ae0fd5e71409bba958b',
  independent: 'f7c9dd6c476b4b93108a15ed2d6db49b73a043bc0020fab2486eca06c56e3b5b',
  actor: '2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28',
  tableMaterial: '08165dbd6d7adb62a46dd24951685f7f36a79f3376e10267342da6944edb0ad6',
  paddleMaterial: '56b1c826fbccfe6430474de048f8825725f9ad1612587b15211fa12577522fa1',
} as const
export type ColdState = {
  qpos: number[]
  qvel: number[]
  ctrl: number[]
  prior: number[]
  phase: number
  fingerTargets: Record<string, number>
  gripQualified: boolean
  physicalTime: number
}
export type Feed = { position: number[]; velocity: number[] }
export type Case = { label: string; initial: ColdState; feed: Feed; active: number[]; passive: number[] }
export type ColdContract = {
  modelSha256: string
  actorSha256: string
  tableMaterialSha256: string
  paddleMaterialSha256: string
  physicsDt: number
  actorControlPeriod: number
  episodeSeconds: number
  actorJointNames: string[]
  defaultJointPos: number[]
  actionScale: number[]
  initialMeasuredMovingGripState: ColdState
  coldFeed: Feed
  motorParams: number[]
}
export type Bank = {
  modelSha256: string
  seed: number
  cases: Array<{
    index: number
    movingGripQualified: boolean
    initialMeasuredMovingGripState: ColdState
    coldFeed: Feed
    activeParams: number[]
    passiveParams: number[]
  }>
}
export type BodyMeta = { id: number; name: string }
export type GeomMeta = {
  id: number
  body: number
  name: string
  type: number
  size: number[]
  rgba: number[]
  vertices?: number[]
  faces?: number[]
}
export type RenderMeta = {
  bodies: BodyMeta[]
  geoms: GeomMeta[]
  fingerBodies: number
  physicsHz: number
}
export type PhysicalResult = {
  hit: boolean
  active: boolean
  incoming: number | null
  outgoing: number | null
  ownBounce: boolean
  opponentBounce: boolean
  legal: boolean
  recovered: boolean
  retained: boolean
  energy: boolean
  netHit: boolean
  illegalContact: boolean
  equipmentTouch: boolean
  strikeEpisodes: number
  bounceCOR: number[]
  force: number
}
export type Frame = {
  time: number
  wallSeconds: number
  bodyPos: Float64Array
  bodyQuat: Float64Array
  geomPos: Float64Array
  geomMat: Float64Array
  result: PhysicalResult
  finished: boolean
}
export type WorkerReply =
  | { type: 'ready'; meta: RenderMeta; labels: string[] }
  | { type: 'frame'; frame: Frame }
  | { type: 'status'; state: 'ready' | 'running' | 'paused' | 'finished'; message: string }
  | { type: 'error'; message: string }
export type WorkerCommand =
  { type: 'init' | 'pause' | 'resume' } | { type: 'reset' | 'start'; index: number; passive: boolean }
const finite = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x))
function validState(s: ColdState) {
  return (
    s?.gripQualified === true &&
    finite(s.qpos, 57) &&
    finite(s.qvel, 55) &&
    finite(s.ctrl, 43) &&
    finite(s.prior, 29) &&
    Object.keys(s.fingerTargets ?? {}).length === 14 &&
    Object.values(s.fingerTargets ?? {}).every(Number.isFinite)
  )
}
function validFeed(f: Feed) {
  return f && finite(f.position, 3) && finite(f.velocity, 3)
}
export async function hashBytes(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
export function loadExact(path: string, sha: string) {
  return courtDownload(async (options) => {
    const response = await fetch(path, options)
    if (!response.ok) throw new Error(`Missing exact physical asset ${path}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if ((await hashBytes(bytes)) !== sha) throw new Error(`Physical asset hash mismatch: ${path}`)
    return bytes
  })
}
export function validateTableContract(n: ColdContract, bank: Bank): Case[] {
  if (
    n.modelSha256 !== TABLE_ASSETS.xml ||
    n.actorSha256 !== TABLE_ASSETS.actor ||
    n.tableMaterialSha256 !== TABLE_ASSETS.tableMaterial ||
    n.paddleMaterialSha256 !== TABLE_ASSETS.paddleMaterial ||
    n.physicsDt !== TABLE.physicsDt ||
    n.actorControlPeriod !== TABLE.policyDt ||
    n.episodeSeconds !== TABLE.seconds ||
    n.actorJointNames.length !== 29 ||
    new Set(n.actorJointNames).size !== 29 ||
    !finite(n.defaultJointPos, 29) ||
    !finite(n.actionScale, 29) ||
    !validState(n.initialMeasuredMovingGripState) ||
    !validFeed(n.coldFeed) ||
    !finite(n.motorParams, 12)
  )
    throw new Error('Incompatible exact G1 table-tennis contract')
  if (bank.modelSha256 !== n.modelSha256 || bank.seed !== 926107 || bank.cases.length !== 12)
    throw new Error('Unexpected physical holdout case bank')
  return [
    {
      label: 'Calibrated return',
      initial: n.initialMeasuredMovingGripState,
      feed: n.coldFeed,
      active: n.motorParams,
      passive: [0, 0, 0, 0, 0, 0.12, 0.32],
    },
    ...bank.cases.map((c, i) => {
      if (
        c.index !== i ||
        !c.movingGripQualified ||
        !validState(c.initialMeasuredMovingGripState) ||
        !validFeed(c.coldFeed) ||
        !finite(c.activeParams, 12) ||
        !finite(c.passiveParams, 7)
      )
        throw new Error('Incomplete measured independent cold state')
      return {
        label: `Held-out feed ${String(i + 1).padStart(2, '0')}`,
        initial: c.initialMeasuredMovingGripState,
        feed: c.coldFeed,
        active: c.activeParams,
        passive: c.passiveParams,
      }
    }),
  ]
}
