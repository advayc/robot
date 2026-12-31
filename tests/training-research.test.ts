import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import catalog from '../src/training-lab/research-catalog.json'
import { dossier, loadResearchLedger, matchResearchReport, sourceUrl } from '../src/training-lab/research'
import { loadPinnedResearchEvidence } from '../app/training/research-evidence'
import { frozenResearchReportPath } from '../src/training-lab/research-paths'
import ResearchLadder from '../app/training/research-ladder'

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const read = (path: string) => readFileSync(frozenResearchReportPath(path))
const clone = () => structuredClone(catalog)

test('PR7 frozen reports derive exact observed native, WASM, browser and real CUDA results', () => {
  const ledger = loadPinnedResearchEvidence()
  assert.equal(ledger.sourceCommit, '8943bbeeb29bd18e0be733cba9704318a1c75f54')
  assert.equal(ledger.sourceTree, 'c48270c650c996272dd4716b0d15896d7b900959')
  assert.equal(ledger.entries.length, 11)
  assert.equal(ledger.releaseEligible, false)
  assert.ok(ledger.entries.every((e) => e.releaseEligible === false))
  const m = (id: string) =>
    ledger.entries.find((e) => e.id === id)!.metrics.map((x) => [x.value, x.total ?? null])
  assert.deepEqual(m('quad-t4'), [
    [256, null],
    [16, 16],
    [16, 16],
    [8251, null],
  ])
  assert.deepEqual(m('g1-velocity'), [
    [6, 6],
    [6, null],
  ])
  assert.deepEqual(m('basketball-cpu').slice(0, 3), [
    [60, 60],
    [48, 60],
    [8, 60],
  ])
  assert.deepEqual(m('basketball-t4').slice(0, 4), [
    [9, 12],
    [10, 12],
    [9, 12],
    [10, 12],
  ])
  assert.deepEqual(m('g1-basketball-t4').slice(0, 4), [
    [5, 8],
    [5, 8],
    [6, 8],
    [5, 8],
  ])
  assert.deepEqual(m('g1-reciprocal'), [
    [2, 4],
    [60, null],
    [41, null],
  ])
  assert.deepEqual(m('volley-ppo'), [
    [2304, null],
    [0, 32],
    [32, 32],
    [61440, null],
    [0, 32],
    [32, 32],
    [2719, null],
  ])
  assert.equal(ledger.entries.find((e) => e.id === 'volley-ppo')!.status, 'failed gate')
  assert.deepEqual(m('volley-taps'), [
    [15, 16],
    [0, 16],
    [5, 16],
    [2, 16],
  ])
  assert.deepEqual(m('badminton-ready'), [
    [12, 12],
    [0, 12],
    [0, 12],
    [10, 12],
    [10, 12],
    [2, 8],
  ])
  assert.deepEqual(m('dodgeball-avoid'), [
    [8, 8],
    [5, 8],
    [8, 8],
    [4, 4],
  ])
  for (const r of catalog.reports) {
    assert.equal(digest(read(r.path)), r.sha256)
    assert.equal(read(r.path).byteLength, r.bytes)
  }
})

test('frozen report mismatch, selector, denominator, source path, and release-promotion fail closed', () => {
  assert.throws(
    () =>
      loadResearchLedger(
        catalog,
        (path) => (path === catalog.reports[0].path ? Buffer.from('changed') : read(path)),
        digest,
      ),
    /SHA-256 mismatch/,
  )
  const a = clone()
  Object.assign(a, { releaseEligible: true })
  assert.throws(() => loadResearchLedger(a, read, digest), /frozen research catalog/)
  const b = clone()
  Object.assign(b.entries[0], { releaseEligible: true })
  assert.throws(() => loadResearchLedger(b, read, digest), /promotion/)
  const c = clone()
  c.reports[0].path = '../private.json'
  assert.throws(() => loadResearchLedger(c, read, digest), /report reference/)
  const d = clone()
  d.entries[0].metrics[0].value.path = ['__proto__']
  assert.throws(() => loadResearchLedger(d, read, digest), /selector segment/)
  const e = clone()
  d.entries[0].metrics[0].value.path = ['not-present']
  assert.throws(() => loadResearchLedger(d, read, digest), /missing/)
  Object.assign(e.entries[0].metrics[1], {
    total: { path: ['training_history', 0, 'update'], op: 'value' },
  })
  assert.throws(() => loadResearchLedger(e, read, digest), /trial denominator/)
  const f = clone()
  f.entries[0].sourceLinks = ['https://other.example/a']
  assert.throws(() => loadResearchLedger(f, read, digest), /source path/)
  const g = clone()
  g.entries[0].metrics[0].source = 'docs/locomotion.md'
  assert.throws(() => loadResearchLedger(g, read, digest), /frozen JSON/)
})

test('selected dossier pins source and never promotes; local matching checks the exact bytes', async () => {
  const ledger = loadPinnedResearchEvidence(),
    entry = ledger.entries.find((e) => e.id === 'volley-ppo')!
  const d = dossier(ledger, entry)
  assert.equal(d.releaseEligible, false)
  assert.equal(d.entry.releaseEligible, false)
  assert.equal(d.reportLinks.length, 4)
  assert.ok(
    d.reportLinks.every((r) =>
      r.url.startsWith('https://github.com/advayc/vla-sim/blob/' + ledger.sourceCommit + '/'),
    ),
  )
  assert.ok(d.sourceLinks.every((r) => r.url.includes(ledger.sourceCommit)))
  assert.throws(() => dossier(ledger, { ...entry }), /selected recorded/)
  assert.throws(() => sourceUrl(ledger.sourceCommit, '../unsafe'), /Invalid pinned source/)
  const raw = read(entry.reports[1].path),
    match = await matchResearchReport(raw, entry.reports)
  assert.equal(match.match?.sha256, entry.reports[1].sha256)
  assert.equal(
    (await matchResearchReport(Buffer.from('same text is not same bytes'), entry.reports)).match,
    undefined,
  )
  const changed = Buffer.from(raw)
  changed[0] ^= 1
  assert.equal((await matchResearchReport(changed, entry.reports)).match, undefined)
  await assert.rejects(() => matchResearchReport(new Uint8Array(0), entry.reports), /nonempty/)
  await assert.rejects(
    () => matchResearchReport(new Uint8Array(4 * 1024 * 1024 + 1), entry.reports),
    /4 MiB/,
  )
})

test('server-rendered research component has accessible filters, explicit failures, local verification, no model promotion', () => {
  const ledger = loadPinnedResearchEvidence(),
    html = renderToStaticMarkup(createElement(ResearchLadder, { ledger }))
  assert.match(html, /Evidence before promotion/)
  assert.match(html, /aria-label="Filter research by task"/)
  assert.match(html, /aria-label="Filter research by runtime"/)
  assert.match(html, /aria-pressed="true"/)
  assert.match(html, /failed gate/)
  assert.match(html, /No automatic model promotion/)
  assert.match(html, /Actual CUDA/)
  assert.match(html, /No GPU starts here|no GPU starts here/)
  assert.match(html, /Verify a local report copy/)
  assert.match(html, /research-ladder\.svg/)
  assert.doesNotMatch(html, /research-ladder\.excalidraw/)
  assert.match(html, /Export evidence dossier/)
})

test('editable Excalidraw and matching vector diagram contain actual editable elements', () => {
  const d = JSON.parse(readFileSync('public/media/diagrams/research-ladder.excalidraw', 'utf8'))
  assert.equal(d.type, 'excalidraw')
  assert.equal(d.version, 2)
  assert.ok(d.elements.length >= 25)
  assert.ok(d.elements.some((e: { type: string }) => e.type === 'arrow'))
  assert.ok(
    d.elements.some(
      (e: { type: string; text: string }) => e.type === 'text' && e.text.includes('Failed or mixed'),
    ),
  )
  assert.equal(Object.keys(d.files).length, 0)
  const svg = readFileSync('public/media/diagrams/research-ladder.svg', 'utf8')
  assert.match(svg, /<svg/)
  assert.match(svg, /Evidence before promotion/)
})

test('PR7 frozen summary remains byte-exact and current PR8 evidence stays separate', () => {
  const logical = 'reports/sports/badminton-learning/learning-summary.json'
  assert.equal(
    frozenResearchReportPath(logical),
    'reports/sports/badminton-learning/learning-summary-pr7-snapshot.json',
  )
  assert.equal(read(logical).byteLength, 10497)
  assert.equal(digest(read(logical)), 'e83359f26ca0b93642f70ea75a053bcad0dd862a378f5085e645bad5430ba427')
  assert.notEqual(digest(readFileSync(logical)), digest(read(logical)))
  assert.equal(
    frozenResearchReportPath('reports/g1-official-velocity-native.json'),
    'reports/g1-official-velocity-native.json',
  )
})
