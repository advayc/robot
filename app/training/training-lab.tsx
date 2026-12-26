'use client'

import { useMemo, useState } from 'react'
import type { ChangeEvent } from 'react'
import {
  configuredNotebook,
  defaultConfig,
  parseConfig,
  rewardDefaults,
  robots,
  skills,
  trainArgs,
} from '../../src/training-lab/config'
import type { Notebook, RunConfig } from '../../src/training-lab/config'
import { localJson, parseEvidence, verifyFiles } from '../../src/training-lab/evidence'
import type { Evidence } from '../../src/training-lab/evidence'
import { sha256 } from '../../src/model/locomotion-contract'
import './lab.css'
import ResearchLadder from './research-ladder'
import type { ResearchLedger } from '../../src/training-lab/research'
import RecoveryBenchmarkPanel from './recovery-benchmark'
import type { RecoveryBenchmark } from '../../src/training-lab/recovery-benchmark'

type Run = { id: string; label: string; raw: unknown; policy?: string }
const names = {
  biped: 'Biped',
  quad: 'Quadruped · 6 servos',
  quad4: 'Quadruped · 4 servos',
  spot: 'Spot',
}
const skillName: Record<string, string> = {
  stand: 'Stand',
  forward: 'Forward',
  back: 'Backward',
  slideLeft: 'Slide left',
  slideRight: 'Slide right',
  left: 'Turn left',
  right: 'Turn right',
}
const rewardName: Record<string, string> = {
  linear: 'Linear tracking',
  yaw: 'Yaw tracking',
  upright: 'Stay upright',
  height: 'Height deviation',
  smoothness: 'Control changes',
  vertical: 'Vertical velocity',
}
const rewardHelp: Record<string, string> = {
  linear: 'Reward matching commanded planar velocity.',
  yaw: 'Reward matching commanded turn rate.',
  upright: 'Reward maintaining vertical body orientation.',
  height: 'Penalize deviation from neutral height.',
  smoothness: 'Penalize abrupt actuator target changes.',
  vertical: 'Penalize vertical velocity.',
}
const budgetFields = [
  ['worlds', 'Parallel worlds', 1, 2048],
  ['horizon', 'Steps / world / update', 16, 1024],
  ['updates', 'PPO updates', 1, 200],
  ['controlSteps', 'Physics steps / action', 1, 16],
  ['seed', 'Training seed', 0, 2147483647],
] as const
function save(name: string, payload: Blob) {
  const url = URL.createObjectURL(payload),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const json = (name: string, data: unknown) =>
  save(
    name,
    new Blob([JSON.stringify(data, null, 2) + '\n'], {
      type: 'application/json',
    }),
  )
function fmt(x: number, digits = 2) {
  return x.toLocaleString('en-US', { maximumFractionDigits: digits })
}
function Chart({ evidence }: { evidence: Evidence }) {
  const points = evidence.training_history
  const ys = points.map((p) => p.mean_step_reward)
  const low = Math.floor((Math.min(...ys) - 0.05) * 10) / 10,
    high = Math.ceil((Math.max(...ys) + 0.05) * 10) / 10
  const x = (i: number) => (points.length === 1 ? 179 : 48 + (i * 262) / (points.length - 1))
  const y = (v: number) => 111 - ((v - low) / (high - low)) * 85
  return (
    <figure className="lab-chart">
      <figcaption>Recorded mean step reward</figcaption>
      <svg
        viewBox="0 0 340 143"
        role="img"
        aria-label={`Mean step reward: ${points.map((p) => `update ${p.update}: ${fmt(p.mean_step_reward, 4)}`).join('; ')}`}
      >
        {[low, (low + high) / 2, high].map((v) => (
          <g key={v}>
            <line x1="48" x2="310" y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x="40" y={y(v) + 4} textAnchor="end">
              {fmt(v)}
            </text>
          </g>
        ))}
        {points.length > 1 && (
          <polyline
            points={points.map((p, i) => x(i) + ',' + y(p.mean_step_reward)).join(' ')}
            stroke="var(--accent-ink)"
            strokeWidth="2.5"
            fill="none"
          />
        )}
        {points.map((p, i) => (
          <circle key={p.update} cx={x(i)} cy={y(p.mean_step_reward)} r="4" fill="var(--accent-ink)">
            <title>{`Update ${p.update}: ${fmt(p.mean_step_reward, 5)}`}</title>
          </circle>
        ))}
        <text x="48" y="132">
          Update {points[0].update}
        </text>
        {points.length > 1 && (
          <text x="310" y="132" textAnchor="end">
            {points.at(-1)!.update}
          </text>
        )}
      </svg>
      <p>
        {points.length === 1
          ? 'One recorded update; no trend can be inferred.'
          : 'These are recorded updates through the selected checkpoint, not a learning forecast.'}
      </p>
    </figure>
  )
}
export default function TrainingLab({
  runs,
  notebook,
  research,
  recovery,
}: {
  runs: Run[]
  notebook: Notebook
  research: ResearchLedger
  recovery: RecoveryBenchmark
}) {
  const published = useMemo(() => runs.map((r) => ({ ...r, e: parseEvidence(r.raw) })), [runs])
  const [config, setConfig] = useState<RunConfig>(defaultConfig)
  const [selected, setSelected] = useState('t4')
  const [custom, setCustom] = useState<({ e: Evidence } & Run)[]>([])
  const [feedback, setFeedback] = useState('')
  const [pair, setPair] = useState<Awaited<ReturnType<typeof verifyFiles>>>()
  const [checkpoint, setCheckpoint] = useState<{
    file: File
    digest: string
  }>()
  const [theme, setTheme] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const all = [...published, ...custom]
  const run = all.find((r) => r.id === selected) ?? published[0]
  const e = run.e
  let checked: RunConfig | undefined,
    error = ''
  try {
    checked = parseConfig(config)
  } catch (ex) {
    error = (ex as Error).message
  }
  const set = <K extends keyof RunConfig>(k: K, v: RunConfig[K]) => setConfig((c) => ({ ...c, [k]: v }))
  const load =
    (kind: 'config' | 'report' | 'pair' | 'checkpoint') =>
    async (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (!files.length) return
      setBusy(true)
      setFeedback('')
      if (kind === 'pair') setPair(undefined)
      if (kind === 'checkpoint') setCheckpoint(undefined)
      try {
        if (kind === 'config') {
          if (files.length !== 1) throw Error('Choose one config.')
          setConfig(parseConfig(await localJson(files[0])))
          setFeedback('Configuration imported.')
        } else if (kind === 'report') {
          if (files.length !== 1) throw Error('Choose one evaluation report.')
          const raw = await localJson(files[0]),
            parsed = parseEvidence(raw)
          const id = 'import-' + parsed.manifest.onnxSha256
          setCustom((c) => [
            ...c.filter((r) => r.id !== id),
            {
              id,
              label: 'Imported · ' + parsed.manifest.robot,
              raw,
              e: parsed,
            },
          ])
          setSelected(id)
          setFeedback(
            'Report structure and counts checked. Imported claims are not independently verified.',
          )
        } else if (kind === 'pair') {
          const result = await verifyFiles(
            files,
            published.map((r) => r.e.manifest),
          )
          setPair(result)
          setFeedback('Matching SHA-256 and released robot contract checked. No model was executed.')
        } else {
          if (
            files.length !== 1 ||
            !files[0].name.toLowerCase().endsWith('.pt') ||
            !files[0].size ||
            files[0].size > 64 * 1024 * 1024
          )
            throw Error('Choose a .pt checkpoint under 64 MiB.')
          setCheckpoint({
            file: files[0],
            digest: await sha256(new Uint8Array(await files[0].arrayBuffer())),
          })
          setFeedback(
            'Checkpoint fingerprinted only. Use a trusted trainer checkpoint; the browser does not deserialize it.',
          )
        }
      } catch (ex) {
        setFeedback('Import rejected: ' + (ex instanceof Error ? ex.message : 'Unknown error'))
      } finally {
        setBusy(false)
      }
    }
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('robot.theme', next)
    } catch {}
    setTheme(next)
  }
  return (
    <div className="training-lab">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="wrap header">
        <a className="wordmark" href="/about" aria-label="Robot home">
          robot
        </a>
        <nav aria-label="Main">
          <a href="/">Simulator</a>
          <a href="/learn" className="hide-small">
            Learn
          </a>
          <a href="/flex" className="hide-small">
            Deformables
          </a>
          <a href="/arena" className="hide-small">
            Arena
          </a>
          <a href="/embodiments" className="hide-small">
            Embodiments
          </a>
          <a aria-current="page" href="/training">
            Training
          </a>
        </nav>
        <button
          className="theme"
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
          title="Toggle color theme"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {theme === 'dark' ? (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
              </>
            ) : (
              <path d="M20.3 15.5A8.5 8.5 0 0 1 8.5 3.7 8.7 8.7 0 1 0 20.3 15.5Z" />
            )}
          </svg>
        </button>
      </header>
      <main id="main" className="wrap lab-main">
        <div className="lab-hero">
          <div>
            <p className="eyebrow">Experiment workbench · 04</p>
            <h1>
              Train. Measure.
              <br />
              Repeat.
            </h1>
            <p className="lead">
              Design a bounded reinforcement-learning run, inspect real experiment results, and bring the
              exact exported policy back to the simulator.
            </p>
          </div>
          <aside className="lab-note">
            <span className="lab-pill">Local configuration</span>
            <strong>No GPU starts here.</strong>
            <p>
              This site prepares an experiment. You explicitly run the generated notebook on Colab or
              locally; the browser runs inference and visual simulation.
            </p>
          </aside>
        </div>
        <section aria-labelledby="configure">
          <div className="lab-heading">
            <div>
              <p className="eyebrow">01 / Experiment design</p>
              <h2 id="configure">Configure a training run</h2>
            </div>
            <button
              className="button"
              onClick={() => setConfig({ ...defaultConfig, reward: { ...rewardDefaults } })}
            >
              Reset defaults
            </button>
          </div>
          <div className="lab-grid">
            <div className="lab-panel">
              <h3>Robot and task</h3>
              <label className="lab-field">
                Robot
                <select
                  value={config.robot}
                  onChange={(v) => set('robot', v.target.value as RunConfig['robot'])}
                >
                  {robots.map((r) => (
                    <option key={r} value={r}>
                      {names[r]}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset>
                <legend>Command-conditioned skills</legend>
                <div className="lab-skills">
                  {skills.map((s) => (
                    <label key={s} className="lab-check">
                      <input
                        type="checkbox"
                        checked={config.skills.includes(s)}
                        onChange={(ev) =>
                          set(
                            'skills',
                            ev.target.checked
                              ? [...config.skills, s]
                              : config.skills.filter((k) => k !== s),
                          )
                        }
                      />
                      {skillName[s]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="lab-check">
                <input
                  type="checkbox"
                  checked={config.scratch}
                  onChange={(ev) => set('scratch', ev.target.checked)}
                />
                Train without the fitted gait prior
              </label>
              <p className="lab-small">
                Twin arms and Go2 are not supported by the released locomotion trainer. This experiment is
                flat-floor locomotion, not a full VLA or sports policy.
              </p>
              <h3>Compute</h3>
              <label className="lab-field">
                Physics backend
                <select
                  value={config.backend}
                  onChange={(ev) => {
                    const backend = ev.target.value as RunConfig['backend']
                    setConfig((c) => ({
                      ...c,
                      backend,
                      device: backend === 'warp' ? 'cuda:0' : c.device,
                      worlds: backend === 'cpu' ? Math.min(c.worlds, 64) : c.worlds,
                    }))
                  }}
                >
                  <option value="warp">MuJoCo Warp · CUDA GPU</option>
                  <option value="cpu">Native MuJoCo · CPU</option>
                </select>
              </label>
              <label className="lab-field">
                PyTorch device
                <select
                  value={config.device}
                  onChange={(ev) => set('device', ev.target.value as RunConfig['device'])}
                >
                  <option value="cuda:0">CUDA GPU (explicit)</option>
                  <option value="cpu" disabled={config.backend === 'warp'}>
                    CPU
                  </option>
                </select>
              </label>
              <div className="lab-fields">
                {budgetFields.map(([k, label, min, max]) => (
                  <label className="lab-field" key={k}>
                    {label}
                    <input
                      type="number"
                      min={min}
                      max={k === 'worlds' && config.backend === 'cpu' ? 64 : max}
                      value={Number.isNaN(config[k]) ? '' : config[k]}
                      onChange={(ev) => set(k, ev.target.valueAsNumber)}
                    />
                  </label>
                ))}
              </div>
            </div>
            <div className="lab-panel">
              <h3>Reward shaping</h3>
              <p className="lab-small">
                Choose weights for the same PPO objective. Positive terms reward tracking and balance;
                penalties discourage unstable movement. Termination and skill qualification gates are
                unchanged.
              </p>
              {Object.entries(config.reward).map(([k, v]) => (
                <div className="lab-reward" key={k}>
                  <label htmlFor={'reward-' + k}>{rewardName[k]}</label>
                  <span>{v}</span>
                  <input
                    id={'reward-' + k}
                    type="range"
                    min="0"
                    max="3"
                    step=".005"
                    value={v}
                    onChange={(ev) =>
                      set('reward', {
                        ...config.reward,
                        [k]: ev.target.valueAsNumber,
                      })
                    }
                  />
                  <p>{rewardHelp[k]}</p>
                </div>
              ))}
              <button className="button lab-compact" onClick={() => set('reward', { ...rewardDefaults })}>
                Restore baseline weights
              </button>
            </div>
          </div>
          <div className="lab-export lab-panel">
            <div>
              <p className="eyebrow">Run budget</p>
              <strong className="lab-big">
                {Number.isFinite(config.worlds * config.horizon * config.updates)
                  ? fmt(config.worlds * config.horizon * config.updates, 0)
                  : '–'}{' '}
                <small>transitions</small>
              </strong>
              <p className="lab-small">
                Cost and runtime depend on GPU, physics and validation; no speed or credit estimate is
                implied.
              </p>
            </div>
            <div className="lab-actions">
              <button
                className="button primary"
                disabled={!checked}
                onClick={() =>
                  checked && json('Robot-training.ipynb', configuredNotebook(notebook, checked))
                }
              >
                Download Colab notebook
              </button>
              <button
                className="button"
                disabled={!checked}
                onClick={() => checked && json('robot-training-config.json', checked)}
              >
                Export config
              </button>
            </div>
            <label className="lab-file">
              Load config
              <input type="file" accept=".json" disabled={busy} onChange={load('config')} />
            </label>
            {error && (
              <p className="lab-error" role="alert">
                {error}
              </p>
            )}
            <details className="lab-command">
              <summary>Run locally with the same settings</summary>
              <pre>
                {checked
                  ? `PYTHONPATH=training python ${trainArgs(checked).join(' ')} --out artifacts/my-run\nPYTHONPATH=training python -m locomotion.cli export --robot ${checked.robot} --checkpoint artifacts/my-run/best.pt --out artifacts/my-run/export`
                  : 'Correct the settings to generate the command.'}
              </pre>
              <p>Install the matching requirements first. Use a fresh output directory for each run.</p>
            </details>
          </div>
        </section>
        <section aria-labelledby="results">
          <div className="lab-heading">
            <div>
              <p className="eyebrow">02 / Experiment evidence</p>
              <h2 id="results">What actually happened?</h2>
            </div>
            <label className="lab-field lab-choose">
              Recorded experiment
              <select value={run.id} onChange={(ev) => setSelected(ev.target.value)}>
                {all.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="lab-metrics">
            {[
              [`${e.holdout_onnx.total_passed}/${e.holdout_onnx.total_trials}`, 'ONNX holdout trials'],
              [e.manifest.supportedSkills.length, 'Qualified skills'],
              [fmt(e.training_history.at(-1)!.total_steps, 0), 'Recorded transitions'],
              [
                e.training_settings.backend === 'warp' ? 'Warp / CUDA' : 'CPU physics',
                'Training physics',
              ],
            ].map(([v, k]) => (
              <div key={k}>
                <strong>{v}</strong>
                <span>{k}</span>
              </div>
            ))}
          </div>
          <p className="lab-provenance">
            {run.id.startsWith('import-')
              ? 'User-imported report · structural checks only, no independent verification.'
              : run.id === 't4'
                ? 'Verified NVIDIA Tesla T4 Colab integration pilot · exact exported ONNX, separately evaluated on CPU MuJoCo. Not a throughput benchmark.'
                : 'Repository-recorded PPO pilot · CPU physics, flat-floor simulation only.'}
          </p>
          <div className="lab-grid">
            <div className="lab-panel">
              <Chart evidence={e} />
              <h3>Validation per update</h3>
              <div
                className="lab-scroll"
                tabIndex={0}
                role="region"
                aria-label="Validation per update table"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Update</th>
                      <th>Mean reward</th>
                      <th>Selection trials</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.training_history.map((p) => (
                      <tr key={p.update}>
                        <td>
                          {p.update}
                          {p.update === e.checkpoint_update ? ' ★' : ''}
                        </td>
                        <td>{fmt(p.mean_step_reward, 5)}</td>
                        <td>
                          {p.validation_passed}/{p.validation_total}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="lab-small">
                ★ Selected checkpoint (selection seed 913). The separate holdout below uses seed{' '}
                {e.holdout_onnx.seed}.
              </p>
            </div>
            <div className="lab-panel">
              <h3>Skill qualification</h3>
              <div
                className="lab-scroll"
                tabIndex={0}
                role="region"
                aria-label="Skill qualification table"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Skill</th>
                      <th>PyTorch</th>
                      <th>ONNX</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(e.holdout_onnx.tests).map(([k, v]) => (
                      <tr key={k}>
                        <td>{skillName[k]}</td>
                        <td>
                          {e.holdout_pytorch.tests[k].passed}/{e.holdout_pytorch.tests[k].trials}
                        </td>
                        <td>
                          {v.passed}/{v.trials}
                        </td>
                        <td>
                          {e.manifest.supportedSkills.includes(k as never)
                            ? 'Qualified'
                            : 'Not qualified'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="lab-small">
                A skill qualifies only if every held-out trial passes in both PyTorch and the exact ONNX
                artifact. Maximum numerical parity error: {e.onnx_max_abs_control_error.toExponential(3)}.
              </p>
            </div>
          </div>
          <div className="lab-panel lab-compare">
            <h3>Compare recorded policies</h3>
            <p className="lab-small">
              Different robots, commands, seeds and budgets are not interchangeable benchmarks. Compare
              qualified skill counts and actual trial denominators; reward scales may differ.
            </p>
            <div
              className="lab-scroll"
              tabIndex={0}
              role="region"
              aria-label="Recorded policy comparison table"
            >
              <table>
                <thead>
                  <tr>
                    <th>Policy</th>
                    <th>Physics</th>
                    <th>ONNX trials</th>
                    <th>Skills</th>
                    <th>Transitions</th>
                  </tr>
                </thead>
                <tbody>
                  {all.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <button className="lab-link" onClick={() => setSelected(r.id)}>
                          {r.label}
                        </button>
                      </td>
                      <td>{r.e.training_settings.backend}</td>
                      <td>
                        {r.e.holdout_onnx.total_passed}/{r.e.holdout_onnx.total_trials}
                      </td>
                      <td>{r.e.manifest.supportedSkills.length}</td>
                      <td>{fmt(r.e.training_history.at(-1)!.total_steps, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="lab-actions">
              <button className="button" onClick={() => json('robot-evaluation.json', run.raw)}>
                Export selected report
              </button>
              {run.policy && (
                <>
                  <a className="button" href={run.policy + '.json'} download>
                    Manifest
                  </a>
                  <a className="button" href={run.policy + '.onnx'} download>
                    ONNX policy
                  </a>
                </>
              )}
            </div>
          </div>
        </section>
        <ResearchLadder ledger={research} />
        <RecoveryBenchmarkPanel benchmark={recovery} />
        <section aria-labelledby="files">
          <div className="lab-heading">
            <div>
              <p className="eyebrow">05 / Artifacts</p>
              <h2 id="files">Bring your results back</h2>
            </div>
          </div>
          <div className="lab-grid">
            <div className="lab-panel">
              <h3>Import experiment evidence</h3>
              <p>
                Choose the trainer's <code>*-evaluation.json</code> report to inspect its real recorded
                metrics. Imported numbers are self-reported, not rerun here.
              </p>
              <label className="lab-file">
                Evaluation report
                <input type="file" accept=".json" disabled={busy} onChange={load('report')} />
              </label>
              <h3>Checkpoint fingerprint</h3>
              <p>
                Choose your trusted <code>latest.pt</code> to check its SHA-256 and save it unchanged. To
                resume, enable the generated notebook's resume flag and upload the same checkpoint there.
              </p>
              <label className="lab-file">
                Checkpoint
                <input type="file" accept=".pt" disabled={busy} onChange={load('checkpoint')} />
              </label>
              {checkpoint && (
                <>
                  <p className="lab-hash">
                    {checkpoint.file.name}
                    <br />
                    {checkpoint.digest}
                  </p>
                  <button className="button" onClick={() => save(checkpoint.file.name, checkpoint.file)}>
                    Save checkpoint unchanged
                  </button>
                </>
              )}
            </div>
            <div className="lab-panel">
              <h3>Inspect a matching policy pair</h3>
              <p>
                Choose JSON and ONNX together. We check the local file hash and released robot control
                contract, never execute arbitrary ONNX or deserialize checkpoint files in this lab.
              </p>
              <label className="lab-file">
                Manifest and ONNX
                <input
                  type="file"
                  accept=".json,.onnx"
                  multiple
                  disabled={busy}
                  onChange={load('pair')}
                />
              </label>
              {pair && (
                <>
                  <p className="lab-hash">Matching bytes: {pair.manifest.onnxSha256}</p>
                  <div className="lab-actions">
                    <button
                      className="button"
                      onClick={() => save(pair.manifestFile.name, pair.manifestFile)}
                    >
                      Save manifest
                    </button>
                    <button className="button" onClick={() => save(pair.weights.name, pair.weights)}>
                      Save ONNX
                    </button>
                  </div>
                </>
              )}
              <p className="lab-small">
                A matching hash does not guarantee safe or successful movement. To use a trusted qualified
                pair, choose its matching body in the simulator and import both files from the
                learned-controller panel; it checks compatibility and inference output again.
              </p>
              <a className="button" href="/">
                Open simulator
              </a>
            </div>
          </div>
          <p className="lab-feedback" role="status" aria-live="polite">
            {busy ? 'Checking local files…' : feedback}
          </p>
        </section>
        <section aria-labelledby="pipeline">
          <div className="lab-heading">
            <div>
              <p className="eyebrow">06 / Architecture</p>
              <h2 id="pipeline">One experiment, two runtimes</h2>
            </div>
          </div>
          <figure className="lab-diagram">
            <img
              src="/media/diagrams/training-lab.svg"
              alt="Training config flows into explicit Colab CPU or CUDA training; checkpoints export to exact ONNX holdout, then verified policy import into local browser."
            />
            <figcaption>
              <a href="/media/diagrams/training-lab.excalidraw" download>
                Download editable Excalidraw source
              </a>
            </figcaption>
          </figure>
          <div className="lab-grid">
            <div className="lab-panel">
              <h3>Colab: train</h3>
              <p>
                Download your generated notebook, then upload it to{' '}
                <a href="https://colab.research.google.com/">Google Colab</a>. Select a GPU runtime when
                using CUDA. Use the public training kit (<code>python scripts/package_locomotion.py</code>
                ) from the matching repository revision. Or choose the public GitHub source option and
                enter the full commit SHA. Run cells explicitly; save results and disconnect when
                finished.
              </p>
              <p>
                MuJoCo Warp batches worlds on NVIDIA CUDA; the CPU backend uses native MuJoCo instead.
                PyTorch's device is independent when physics uses CPU. A CUDA request fails rather than
                silently becoming CPU.
              </p>
            </div>
            <div className="lab-panel">
              <h3>Browser: infer</h3>
              <p>
                The released simulator's ONNX worker can use WebGPU if available and WebAssembly
                otherwise. Browser physics still uses MuJoCo WebAssembly, not CUDA. Training, arbitrary
                hardware support and real robot transfer are not implied.
              </p>
              <p>
                Exported policy weights, manifest and report are separate files; keep the best and latest
                PyTorch checkpoints for repeatable experiments.
              </p>
              <a href="/learn">Learn how the control loop works</a>
            </div>
          </div>
        </section>
      </main>
      <footer className="wrap lab-footer">
        <a href="/">Simulator</a>
        <a href="/learn">How it works</a>
        <a href="/flex">Deformables</a>
        <a href="https://github.com/advayc/vla-sim">Source code</a>
        <span>Built by Advay Chandorkar.</span>
      </footer>
    </div>
  )
}
