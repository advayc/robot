'use client'
import { useState } from 'react'
import type { RecoveryBenchmark, RecoveryCase } from '../../src/training-lab/recovery-benchmark'
import { recoveryDossier } from '../../src/training-lab/recovery-benchmark'
const fmt = (v: number, d = 3) => v.toLocaleString('en-US', { maximumFractionDigits: d })
function Trajectory({ trial }: { trial: RecoveryCase }) {
  // Sampled physical displacement from each runtime's first recorded position;
  // plotting the exact traces side by side, not prescribing any motion.
  const traces = [trial.native.trace, trial.wasm.trace],
    values = traces.map((points) =>
      points.map((p) => Math.hypot(p.rootM[0] - points[0].rootM[0], p.rootM[1] - points[0].rootM[1])),
    )
  const top = Math.max(0.001, ...values.flat()),
    x = (t: number) => 44 + (t / 3) * 266,
    y = (v: number) => 112 - (v / top) * 82
  return (
    <figure className="lab-chart recovery-chart">
      <figcaption>Actual sampled planar displacement from first sample (0.1s)</figcaption>
      <svg
        viewBox="0 0 340 145"
        role="img"
        aria-label="Native and WASM physical sampled planar displacement trajectories, 0.1 to 3 solver seconds"
      >
        <line x1="44" x2="310" y1="112" y2="112" stroke="var(--line)" />
        <line x1="44" x2="310" y1="30" y2="30" stroke="var(--line)" />
        <text x="40" y="34" textAnchor="end">
          {fmt(top, 4)}m
        </text>
        <text x="40" y="116" textAnchor="end">
          0
        </text>
        {traces.map((points, i) => (
          <polyline
            key={i}
            points={points.map((p, j) => `${x(p.t)},${y(values[i][j])}`).join(' ')}
            fill="none"
            stroke={i ? 'var(--muted)' : 'var(--accent-ink)'}
            strokeWidth={i ? 2 : 3}
            strokeDasharray={i ? '5 3' : undefined}
          />
        ))}
        <text x="44" y="135">
          0s
        </text>
        <text x="310" y="135" textAnchor="end">
          3s
        </text>
      </svg>
      <p>
        Solid native; dashed WASM. Matching traces may overlap. The displayed parity gate uses full 3D
        root trajectories, rather than this 2D view.
      </p>
    </figure>
  )
}
export default function RecoveryBenchmarkPanel({ benchmark }: { benchmark: RecoveryBenchmark }) {
  const [body, setBody] = useState(benchmark.models[0].id),
    [scenario, setScenario] = useState('nominal')
  const model = benchmark.models.find((m) => m.id === body) ?? benchmark.models[0],
    trial = model.cases.find((c) => c.id === scenario) ?? model.cases[0]
  function save() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(recoveryDossier(benchmark, model, trial), null, 2) + '\n'], {
        type: 'application/json',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `robot-recovery-${model.id}-${trial.id}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <section aria-labelledby="recovery-benchmark">
      <div className="lab-heading">
        <div>
          <p className="eyebrow">04 / Shared physical benchmark</p>
          <h2 id="recovery-benchmark">Same reset task, different bodies</h2>
        </div>
        <span className="lab-pill research-badge">Actual native + WASM</span>
      </div>
      <p className="lab-small research-intro">
        Four distinct models and exact source controllers, one frozen bank of 13 initial velocity
        disturbances, two seconds stand preparation and three seconds actual physical recovery. Same
        velocity is not the same impulse, body-scale difficulty or capability. No cross-embodiment ranking
        or new release promotion.
      </p>
      <div className="lab-panel recovery-panel">
        <div className="lab-metrics recovery-overview">
          <div>
            <strong>
              {benchmark.parityCases}/{benchmark.totalCases}
            </strong>
            <span>Paired runtime parity checks (not task passes)</span>
          </div>
          <div>
            <strong>{benchmark.seed}</strong>
            <span>Frozen scenario seed</span>
          </div>
          <div>
            <strong>3 s</strong>
            <span>Actual solver time per trial</span>
          </div>
        </div>
        <div
          className="lab-scroll"
          tabIndex={0}
          role="region"
          aria-label="Cross-body physical gate results table"
        >
          <table className="recovery-table">
            <caption>Recorded physical gate results by source model; fixed source order</caption>
            <thead>
              <tr>
                <th scope="col">Source body and controller</th>
                <th scope="col">Native strict</th>
                <th scope="col">WASM strict</th>
                <th scope="col">Runtime parity</th>
              </tr>
            </thead>
            <tbody>
              {benchmark.models.map((m) => (
                <tr key={m.id}>
                  <th scope="row">{m.body}</th>
                  <td>
                    {m.nativeQualified}/{m.trials}
                  </td>
                  <td>
                    {m.wasmQualified}/{m.trials}
                  </td>
                  <td>
                    {m.parityPassed}/{m.trials}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="lab-small">{benchmark.audit}</p>
        <div className="research-filters">
          <label className="lab-field">
            Source body
            <select
              aria-label="Recovery benchmark body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            >
              {benchmark.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.body}
                </option>
              ))}
            </select>
          </label>
          <label className="lab-field">
            Frozen scenario
            <select
              aria-label="Recovery benchmark scenario"
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
            >
              {model.cases.map((c) => (
                <option key={c.id}>{c.id}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="research-meta">
          <span className="lab-pill">
            Native {trial.native.qualified ? 'passes strict gate' : 'fails strict gate'}
          </span>
          <span className="lab-pill">
            WASM {trial.wasm.qualified ? 'passes strict gate' : 'fails strict gate'}
          </span>
          <span className="lab-pill">
            Parity {trial.parity ? 'passes (decision + trajectory)' : 'fails'}
          </span>
        </div>
        <p>
          Actual input Δv x/y ({trial.deltaVxyMps.map((x) => fmt(x, 4)).join(', ')}) m/s, Δyaw{' '}
          {fmt(trial.deltaYawRadps, 4)} rad/s. Model mass {fmt(model.massKg, 3)} kg, physics{' '}
          {fmt(model.physicsDt * 1000, 3)} ms, control {fmt(model.controlDt * 1000, 3)} ms,{' '}
          {model.footGroups} foot groups.
        </p>
        <div className="lab-grid recovery-case" aria-label="Actual selected case evidence">
          <div>
            <Trajectory trial={trial} />
          </div>
          <div>
            <div
              className="lab-scroll"
              tabIndex={0}
              role="region"
              aria-label="Selected case outcomes table"
            >
              <table>
                <caption>Measured case outcomes</caption>
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Native</th>
                    <th>WASM</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['Min height / prepared height', 'minHeightRatio'],
                      ['Peak tilt (rad)', 'peakTiltRad'],
                      ['Final root speed (m/s)', 'finalRootSpeedMps'],
                      ['Final foot support fraction', 'finalSupportFraction'],
                      ['Last-0.5s support fraction', 'windowSupportFraction'],
                    ] as const
                  ).map(([label, key]) => (
                    <tr key={key}>
                      <th scope="row">{label}</th>
                      <td>{fmt(trial.native[key], 4)}</td>
                      <td>{fmt(trial.wasm[key], 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Failed criteria: native <strong>{trial.native.failed.join(', ') || 'none'}</strong>; WASM{' '}
              <strong>{trial.wasm.failed.join(', ') || 'none'}</strong>.
            </p>
            <p>
              Maximum actual sampled root difference:{' '}
              <strong>{trial.rootDifferenceM.toExponential(3)} m</strong>.
            </p>
          </div>
        </div>
        <p className="lab-small">{benchmark.gate}</p>
        <details className="research-provenance">
          <summary>Frozen input, raw report hashes and recorded wall time</summary>
          <p>
            Source model/asset revision <code>{benchmark.sourceCommit}</code>; benchmark files are exact
            checked-in evidence with versioned SHA-256, not a new runtime experiment. Timing includes
            source inference/control, solver and diagnostics on a shared CPU, no renderer. Native ONNX
            ReferenceEvaluator and WASM ONNX Runtime are different implementations; do not use timing as a
            speed leaderboard.
          </p>
          <div className="lab-scroll" tabIndex={0} role="region" aria-label="Recorded wall-time table">
            <table>
              <caption>Actual separate timing (fixed body order)</caption>
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Solver s</th>
                  <th>Native wall s</th>
                  <th>WASM wall s</th>
                </tr>
              </thead>
              <tbody>
                {benchmark.models.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">{m.id}</th>
                    <td>{fmt(m.timing.simulatedSeconds, 2)}</td>
                    <td>{fmt(m.timing.nativeTrialWallSeconds, 3)}</td>
                    <td>{fmt(m.timing.wasmTrialWallSeconds, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul>
            {benchmark.reports.map((r) => (
              <li key={r.path}>
                <strong>{r.path}</strong>
                <span>
                  {r.role} · {fmt(r.bytes, 0)} bytes
                </span>
                <code>{r.sha256}</code>
              </li>
            ))}
          </ul>
        </details>
        <div className="lab-actions">
          <button type="button" className="button" onClick={save}>
            Export selected recovery evidence
          </button>
        </div>
        <p className="lab-small">
          Exports recorded case data and hashes only. No model runs, training, GPU allocation or physical
          hardware.
        </p>
      </div>
      <figure className="lab-diagram research-diagram">
        <img
          src="/media/diagrams/embodiment-recovery-benchmark.svg"
          alt="Four distinct source models share a frozen velocity-reset bank and common physical recovery gate, independently native and WASM evaluated, timing separate"
        />
        <figcaption>
          Same measured task, distinct bodies and limits.{' '}
          <a href="/media/diagrams/embodiment-recovery-benchmark.excalidraw" download>
            Editable Excalidraw
          </a>
        </figcaption>
      </figure>
    </section>
  )
}
