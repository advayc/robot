import { sha256 } from '../model/locomotion-contract'

export const stages = ['Physics baseline', 'Physical holdout', 'CUDA training', 'Runtime parity'] as const
export const backends = ['native', 'wasm', 'cuda', 'browser'] as const
export const statuses = [
  'bounded result',
  'verified pilot',
  'mixed research',
  'failed gate',
  'failed improvement',
] as const
export type Backend = (typeof backends)[number]
export type Stage = (typeof stages)[number]
export type Status = (typeof statuses)[number]
export type ReportRef = {
  path: string
  sha256: string
  bytes: number
  role: string
}
export type ResearchMetric = {
  label: string
  source: string
  value: number
  total?: number
  unit?: string
  precision?: number
}
export type ResearchEntry = {
  id: string
  title: string
  task: string
  stage: Stage
  status: Status
  backends: Backend[]
  availability: string
  scope: string
  gate: string
  limitations: string
  reproduction: string
  metrics: ResearchMetric[]
  reports: ReportRef[]
  sourceLinks: string[]
  releaseEligible: false
}
export type ResearchLedger = {
  schemaVersion: 1
  kind: 'version-locked-research-ledger'
  sourceCommit: string
  sourceTree: string
  releaseEligible: false
  entries: ResearchEntry[]
}
export const reportLimit = 4 * 1024 * 1024
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const safePath = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(v) &&
  !v.split('/').some((p) => p === '.' || p === '..')
const digestPattern = /^[0-9a-f]{64}$/
const commitPattern = /^[0-9a-f]{40}$/
const record = (v: unknown, label: string) => {
  if (!isRecord(v)) throw Error(`Invalid ${label}.`)
  return v
}
const str = (v: unknown, label: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 2000) throw Error(`Invalid ${label}.`)
  return v
}
const list = (v: unknown, label: string) => {
  if (!Array.isArray(v) || !v.length || v.length > 100) throw Error(`Invalid ${label}.`)
  return v
}
const number = (v: unknown, label: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > Number.MAX_SAFE_INTEGER)
    throw Error(`Invalid ${label}.`)
  return v
}
const isn = (v: unknown, allowed: readonly string[]) => typeof v === 'string' && allowed.includes(v)
function lookup(raw: unknown, parts: unknown): unknown {
  if (!Array.isArray(parts) || parts.length > 20) throw Error('Invalid metric selector path.')
  let node = raw
  for (const key of parts) {
    if (
      (typeof key !== 'string' && !(typeof key === 'number' && Number.isInteger(key) && key >= 0)) ||
      ['__proto__', 'constructor', 'prototype'].includes(String(key))
    )
      throw Error('Invalid metric selector segment.')
    if (!node || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, key))
      throw Error(`Metric source missing ${String(key)}.`)
    node = (node as Record<string, unknown>)[String(key)]
  }
  return node
}
function resolve(raw: unknown, selector: unknown): number {
  const spec = record(selector, 'metric selector')
  const selected = lookup(raw, spec.path)
  if (spec.op === 'value') {
    if (spec.where !== undefined) throw Error('Value selector cannot have a predicate.')
    return number(selected, 'metric value')
  }
  if (!Array.isArray(selected)) throw Error('Count selector did not select an array.')
  if (spec.op === 'length') {
    if (spec.where !== undefined) throw Error('Length selector cannot have a predicate.')
    return selected.length
  }
  if (spec.op !== 'count') throw Error('Unsupported metric selector operation.')
  const where = list(spec.where, 'metric predicates').map((item) => {
    const p = record(item, 'metric predicate')
    if (!['boolean', 'number', 'string'].includes(typeof p.equals))
      throw Error('Invalid predicate equality.')
    return p
  })
  return selected.filter((row) => where.every((p) => lookup(row, p.path) === p.equals)).length
}

/** Build-time-only verification: raw report bytes are checked before any metric is derived. */
export function loadResearchLedger(
  raw: unknown,
  read: (path: string) => Uint8Array,
  hash: (bytes: Uint8Array) => string,
): ResearchLedger {
  const root = record(raw, 'research catalog')
  if (
    root.schemaVersion !== 1 ||
    root.kind !== 'version-locked-research-ledger' ||
    root.releaseEligible !== false ||
    typeof root.sourceCommit !== 'string' ||
    !commitPattern.test(root.sourceCommit) ||
    typeof root.sourceTree !== 'string' ||
    !commitPattern.test(root.sourceTree)
  )
    throw Error('Invalid frozen research catalog.')
  const refs = new Map<string, ReportRef>(),
    contents = new Map<string, Uint8Array>()
  for (const item of list(root.reports, 'report references')) {
    const r = record(item, 'report reference')
    if (
      !safePath(r.path) ||
      typeof r.sha256 !== 'string' ||
      !digestPattern.test(r.sha256) ||
      !Number.isInteger(r.bytes) ||
      typeof r.bytes !== 'number' ||
      r.bytes < 1 ||
      r.bytes > reportLimit ||
      refs.has(r.path)
    )
      throw Error('Invalid or duplicate report reference.')
    const bytes = read(r.path)
    if (bytes.length !== r.bytes || hash(bytes) !== r.sha256)
      throw Error(`Frozen report SHA-256 mismatch: ${r.path}`)
    refs.set(r.path, {
      path: r.path,
      sha256: r.sha256,
      bytes: r.bytes,
      role: str(r.role, 'report role'),
    })
    contents.set(r.path, bytes)
  }
  const ids = new Set<string>(),
    used = new Set<string>(),
    parsed = new Map<string, unknown>()
  const entries = list(root.entries, 'research entries').map((item): ResearchEntry => {
    const r = record(item, 'research entry')
    const id = str(r.id, 'entry ID')
    if (
      !/^[a-z0-9-]+$/.test(id) ||
      ids.has(id) ||
      r.releaseEligible !== false ||
      !isn(r.stage, stages) ||
      !isn(r.status, statuses)
    )
      throw Error('Invalid research entry or attempted release promotion.')
    ids.add(id)
    const backend = list(r.backends, 'evidence backends')
    if (new Set(backend).size !== backend.length || backend.some((v) => !isn(v, backends)))
      throw Error('Invalid evidence backend.')
    const paths = list(r.sources, 'entry sources')
    if (new Set(paths).size !== paths.length || paths.some((v) => typeof v !== 'string' || !refs.has(v)))
      throw Error('Unknown entry source.')
    const reports = paths.map((p) => {
      used.add(p as string)
      return refs.get(p as string)!
    })
    const sourceLinks = list(r.sourceLinks, 'source paths')
    if (!sourceLinks.every(safePath) || new Set(sourceLinks).size !== sourceLinks.length)
      throw Error('Invalid source path.')
    const metrics = list(r.metrics, 'metrics').map((item): ResearchMetric => {
      const m = record(item, 'metric')
      if (typeof m.source !== 'string' || !paths.includes(m.source) || !m.source.endsWith('.json'))
        throw Error('Metric must use one frozen JSON report.')
      if (!parsed.has(m.source))
        parsed.set(m.source, JSON.parse(new TextDecoder().decode(contents.get(m.source)!)))
      const data = parsed.get(m.source),
        value = resolve(data, m.value),
        total = m.total === undefined ? undefined : resolve(data, m.total)
      if (
        total !== undefined &&
        (!Number.isSafeInteger(value) || !Number.isSafeInteger(total) || total < 1 || value > total)
      )
        throw Error('Invalid observed trial denominator.')
      const precision = m.precision === undefined ? undefined : number(m.precision, 'precision')
      if (precision !== undefined && (!Number.isInteger(precision) || precision > 8))
        throw Error('Invalid metric precision.')
      return {
        label: str(m.label, 'metric label'),
        source: m.source,
        value,
        ...(total === undefined ? {} : { total }),
        ...(m.unit === undefined ? {} : { unit: str(m.unit, 'metric unit') }),
        ...(precision === undefined ? {} : { precision }),
      }
    })
    return {
      id,
      title: str(r.title, 'title'),
      task: str(r.task, 'task'),
      stage: r.stage as Stage,
      status: r.status as Status,
      backends: backend as Backend[],
      availability: str(r.availability, 'availability'),
      scope: str(r.scope, 'scope'),
      gate: str(r.gate, 'gate'),
      limitations: str(r.limitations, 'limitations'),
      reproduction: str(r.reproduction, 'reproduction'),
      metrics,
      reports,
      sourceLinks: sourceLinks as string[],
      releaseEligible: false,
    }
  })
  if (used.size !== refs.size) throw Error('Unused frozen report reference.')
  return {
    schemaVersion: 1,
    kind: 'version-locked-research-ledger',
    sourceCommit: root.sourceCommit,
    sourceTree: root.sourceTree,
    releaseEligible: false,
    entries,
  }
}
export function sourceUrl(commit: string, path: string) {
  if (!commitPattern.test(commit) || !safePath(path)) throw Error('Invalid pinned source location.')
  return `https://github.com/advayc/vla-sim/blob/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`
}
export function dossier(ledger: ResearchLedger, entry: ResearchEntry) {
  if (!ledger.entries.some((r) => r === entry) || entry.releaseEligible !== false)
    throw Error('Only a selected recorded research entry may be exported.')
  return {
    schemaVersion: 1,
    kind: 'robot-research-evidence-dossier',
    sourceCommit: ledger.sourceCommit,
    sourceTree: ledger.sourceTree,
    releaseEligible: false,
    entry,
    reportLinks: entry.reports.map((x) => ({
      path: x.path,
      url: sourceUrl(ledger.sourceCommit, x.path),
      sha256: x.sha256,
      bytes: x.bytes,
    })),
    sourceLinks: entry.sourceLinks.map((path) => ({
      path,
      url: sourceUrl(ledger.sourceCommit, path),
    })),
    notice:
      'Recorded research evidence only. This dossier does not train, execute, qualify or promote a policy.',
  }
}
export async function matchResearchReport(bytes: Uint8Array, refs: readonly ReportRef[]) {
  if (!bytes.byteLength || bytes.byteLength > reportLimit)
    throw Error('Choose a nonempty evidence file under 4 MiB.')
  const digest = await sha256(bytes)
  return {
    digest,
    match: refs.find((r) => r.bytes === bytes.byteLength && r.sha256 === digest),
  }
}
