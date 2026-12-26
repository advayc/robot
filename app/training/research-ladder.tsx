'use client'
import { useState } from 'react'
import type { ChangeEvent } from 'react'
import {
  dossier,
  matchResearchReport,
  reportLimit,
  sourceUrl,
  backends,
} from '../../src/training-lab/research'
import type { Backend, ResearchLedger } from '../../src/training-lab/research'
const backendNames: Record<Backend, string> = {
  native: 'Native CPU',
  wasm: 'WASM CPU / ONNX',
  cuda: 'Actual CUDA / T4',
  browser: 'Production browser',
}

const displayValue = (v: number, precision = 2) =>
  v.toLocaleString('en-US', { maximumFractionDigits: precision })
export default function ResearchLadder({ ledger }: { ledger: ResearchLedger }) {
  const [task, setTask] = useState('all')
  const [runtime, setRuntime] = useState('all')
  const [selected, setSelected] = useState(ledger.entries[0].id)
  const [verification, setVerification] = useState<{
    id: string
    message: string
  }>()
  const [busy, setBusy] = useState(false)
  const visible = ledger.entries.filter(
    (e) =>
      (task === 'all' || e.task === task) &&
      (runtime === 'all' || e.backends.includes(runtime as Backend)),
  )
  const active = visible.find((e) => e.id === selected) ?? visible[0]
  const tasks = Array.from(new Set(ledger.entries.map((e) => e.task)))
  const save = () => {
    if (!active) return
    const url = URL.createObjectURL(
        new Blob([JSON.stringify(dossier(ledger, active), null, 2) + '\n'], {
          type: 'application/json',
        }),
      ),
      a = document.createElement('a')
    a.href = url
    a.download = `robot-research-${active.id}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const verify = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0],
      entry = active
    event.target.value = ''
    if (!file || !entry) return
    setBusy(true)
    setVerification(undefined)
    try {
      if (!file.size || file.size > reportLimit)
        throw Error('Choose a nonempty evidence file under 4 MiB.')
      const result = await matchResearchReport(new Uint8Array(await file.arrayBuffer()), entry.reports)
      setVerification({
        id: entry.id,
        message: result.match
          ? `Exact byte match: ${result.match.path}. SHA-256 ${result.digest}. This verifies provenance, not policy success.`
          : `No exact file match for this entry. SHA-256 ${result.digest}.`,
      })
    } catch (err) {
      setVerification({
        id: entry.id,
        message: `File not verified: ${(err as Error).message}`,
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby="research-ladder">
      <div className="lab-heading">
        <div>
          <p className="eyebrow">03 / Research ladder</p>
          <h2 id="research-ladder">Evidence before promotion</h2>
        </div>
        <span className="lab-pill research-badge">Pinned source snapshot</span>
      </div>
      <p className="lab-small research-intro">
        Explore actual recorded experiments across embodiments, including negative results. Each observed
        value is derived at site build from an exact SHA-256-checked report. Different tasks, stages,
        models and seeds are not a common leaderboard. A bounded result is not qualification for a match.
      </p>
      <div className="research-backends" aria-label="Recorded evidence environments">
        {(['native', 'wasm', 'cuda', 'browser'] as const).map((b) => (
          <div className="lab-panel" key={b}>
            <strong>{backendNames[b]}</strong>
            <p>
              {b === 'native'
                ? 'Recorded CPU physical dynamics and evaluation.'
                : b === 'wasm'
                  ? 'Recorded browser-compatible CPU solver and inference; not CUDA.'
                  : b === 'cuda'
                    ? 'Recorded real NVIDIA Tesla T4 experiments; no GPU starts here.'
                    : 'Recorded production interaction and solver outcomes; not policy training.'}
            </p>
          </div>
        ))}
      </div>
      <div className="lab-panel research-ledger">
        <div className="research-filters">
          <label className="lab-field">
            Task
            <select
              aria-label="Filter research by task"
              value={task}
              onChange={(e) => {
                setTask(e.target.value)
                setVerification(undefined)
              }}
            >
              <option value="all">All tasks</option>
              {tasks.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="lab-field">
            Evidence runtime
            <select
              aria-label="Filter research by runtime"
              value={runtime}
              onChange={(e) => {
                setRuntime(e.target.value)
                setVerification(undefined)
              }}
            >
              <option value="all">All evidence</option>
              {backends.map((b) => (
                <option value={b} key={b}>
                  {backendNames[b]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="lab-small" role="status" aria-live="polite">
          {visible.length} of {ledger.entries.length} recorded entries. No automatic model promotion.
        </p>
        {visible.length ? (
          <div className="research-grid">
            <div className="research-list" aria-label="Recorded research experiments">
              {visible.map((entry) => (
                <button
                  type="button"
                  className="research-item"
                  aria-pressed={active?.id === entry.id}
                  key={entry.id}
                  onClick={() => {
                    setSelected(entry.id)
                    setVerification(undefined)
                  }}
                >
                  <span className="research-stage">
                    {entry.stage} · {entry.task}
                  </span>
                  <strong>{entry.title}</strong>
                  <span
                    className={`research-status ${entry.status.startsWith('failed') ? 'research-failed' : ''}`}
                  >
                    {entry.status}
                  </span>
                </button>
              ))}
            </div>
            {active && (
              <div className="research-detail" aria-label="Selected experiment evidence">
                <p className="eyebrow">
                  {active.stage} / {active.task}
                </p>
                <h3>{active.title}</h3>
                <div className="research-meta">
                  <span className="lab-pill">{active.status}</span>
                  <span className="lab-pill">{active.availability}</span>
                </div>
                <p>{active.scope}</p>
                <ul className="research-metrics" aria-label="Measured results">
                  {active.metrics.map((m) => (
                    <li key={m.label}>
                      <strong>
                        {displayValue(m.value, m.precision)}
                        {m.total === undefined ? '' : `/${displayValue(m.total, 0)}`}
                        {m.unit ? ` ${m.unit}` : ''}
                      </strong>
                      <span>{m.label}</span>
                    </li>
                  ))}
                </ul>
                <dl className="research-explain">
                  <dt>Qualification gate</dt>
                  <dd>{active.gate}</dd>
                  <dt>Limits and failures</dt>
                  <dd>{active.limitations}</dd>
                  <dt>Reproducibility</dt>
                  <dd>{active.reproduction}</dd>
                </dl>
                <details className="research-provenance">
                  <summary>Exact evidence files and source links</summary>
                  <p>
                    Source commit <code>{ledger.sourceCommit}</code>. Files are pinned to this public
                    source snapshot, not a moving branch. Links require an internet connection; experiment
                    data and fingerprint checks on this page do not.
                  </p>
                  <ul>
                    {active.reports.map((ref) => (
                      <li key={ref.path}>
                        <a href={sourceUrl(ledger.sourceCommit, ref.path)}>{ref.path}</a>
                        <span>
                          {ref.role} · {displayValue(ref.bytes, 0)} bytes
                        </span>
                        <code>{ref.sha256}</code>
                      </li>
                    ))}
                  </ul>
                  <ul>
                    {active.sourceLinks.map((path) => (
                      <li key={path}>
                        <a href={sourceUrl(ledger.sourceCommit, path)}>{path}</a>
                      </li>
                    ))}
                  </ul>
                </details>
                <div className="research-actions">
                  <button className="button" onClick={save}>
                    Export evidence dossier
                  </button>
                  <label className="lab-file">
                    Verify a local report copy
                    <input type="file" accept=".json,.md" disabled={busy} onChange={verify} />
                  </label>
                </div>
                <p className="lab-feedback" role="status" aria-live="polite">
                  {busy
                    ? 'Checking file fingerprint…'
                    : verification?.id === active.id
                      ? verification.message
                      : ''}
                </p>
                <p className="lab-small">
                  File verification checks exact bytes only; it does not execute a policy or independently
                  re-run the experiment.
                </p>
              </div>
            )}
          </div>
        ) : (
          <p>No recorded entries match these filters. Choose another task or evidence runtime.</p>
        )}
      </div>
      <figure className="lab-diagram research-diagram">
        <img
          src="/media/diagrams/research-ladder.svg"
          alt="Version-locked evidence ladder: real experiment report, byte hash check, measured physical holdout and matched baseline, runtime parity, then explicit separate promotion gate. Failure stays research evidence."
        />
        <figcaption>
          Recorded native/WASM evaluation and actual GPU training are distinct evidence.{' '}
          <a href="/media/diagrams/research-ladder.excalidraw" download>
            Editable Excalidraw
          </a>
        </figcaption>
      </figure>
    </section>
  )
}
