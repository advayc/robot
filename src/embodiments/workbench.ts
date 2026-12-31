import type { PoseKind } from './main'
export { mountPoseLab } from './main'

const steps = `
  <section class="g1-scripted-control" aria-label="Scripted supported steps">
    <h3>Supported scripted steps</h3>
    <p>
      <a href="/g1-locomotion">Try official learned G1 walking →</a> (separate training-compatible physics).
    </p>
    <p class="explain">
      Test a real weight shift, foot lift, plant and recovery. One or two steps from reset; not a
      learned walking policy.
    </p>
    <div class="g1-step-actions">
      <label for="g1-step-side" class="visually-hidden">First swing foot</label>
      <select id="g1-step-side" aria-label="First swing foot" disabled>
        <option value="right">Right foot</option>
        <option value="left">Left foot</option>
      </select>
      <button id="g1-step" type="button" disabled>Step forward (scripted)</button>
      <button id="g1-step-twice" class="g1-two-step-button" type="button" disabled>
        Two steps forward (scripted)
      </button>
    </div>
    <p id="g1-step-info">Loading step plan…</p>
  </section>`

// Only these fixed strings enter the template. Model data and errors use textContent.
const go2 = {
  id: 'go2',
  name: 'Go2',
  status: 'model-state',
  motors: '12 torque actuators',
  controller: 'PD CONTROLLER',
  description: 'Run a torque-driven pose on the official Unitree Go2 model.',
  crouch: 'Crouch',
  height: 'Body height',
  torque: 'Peak motor torque',
  note: 'Go2 is a separate pose experiment, not a VLA body. Choose one of the four VLA robots above to return to language control.',
  href: './embodiments',
  link: 'Model details and license',
}
const g1 = {
  id: 'g1',
  name: 'G1',
  status: 'g1-state',
  motors: '29 position servos',
  controller: 'POSITION SERVOS',
  description: 'Try a bounded standing pose on the original 29-joint G1.',
  crouch: 'Squat',
  height: 'Pelvis height',
  torque: 'Peak applied torque',
  note: 'G1 uses its original force-limited position servos and measured floor contact. Select another robot to use language commands, teaching and learned policies.',
  href: './licenses/unitree-g1.txt',
  link: 'Official G1 model license',
}

export function poseMarkup(kind: PoseKind) {
  const pose = kind === 'g1' ? g1 : go2
  const { id, name } = pose
  return `
    <section class="viewer go2-stage" id="${id}-stage" aria-label="Unitree ${name} 3D simulation" hidden>
      <canvas id="${id}-canvas" tabindex="0" aria-label="Orbit or zoom the Unitree ${name} physical model."></canvas>
      <div class="caption">
        <h1>${name}</h1>
        <p>Unitree Robotics · ${pose.motors}</p>
      </div>
      <div class="view-options toolbar" role="group" aria-label="${name} viewer">
        <button class="icon switch" id="${id}-grid" type="button" aria-pressed="true"
          aria-label="Show ${name} grid" title="Toggle grid"><i data-icon="grid2X2"></i></button>
        <button class="icon" id="${id}-camera" type="button"
          aria-label="Reset ${name} camera" title="Reset camera"><i data-icon="orbit"></i></button>
      </div>
      <div class="go2-stage-note" id="${id}-loading" role="status">
        <span class="loader"></span>Loading ${name} model
      </div>
      <div class="go2-transport" aria-label="Simulation time">
        <span>Simulated time</span><strong id="${id}-time">0.00 s</strong>
      </div>
    </section>
    <aside id="${id}-rail" aria-label="${name} pose workbench" hidden>
      <section class="go2-pane">
        <div class="pane-title">
          <h2>Pose control</h2>
          <span class="status" id="${pose.status}" role="status" data-state="loading">Loading model…</span>
        </div>
        <p class="go2-tag">PHYSICS TEST · ${pose.controller}</p>
        <p class="explain">
          ${pose.description} Pose tests only: language and learned locomotion are not enabled for this body.
        </p>
        <div class="go2-actions">
          <button type="button" id="${id}-stand" class="go2-primary" disabled>Stand</button>
          <button type="button" id="${id}-crouch" disabled>${pose.crouch}</button>
          <button type="button" id="${id}-pause" disabled>Pause</button>
          <button type="button" id="${id}-reset" disabled>Reset</button>
        </div>
        <p id="${id}-error" role="alert" hidden></p>
        ${kind === 'g1' ? steps : ''}
        <div class="go2-divider"></div>
        <h3>Live measurements</h3>
        <dl class="go2-readings">
          <div><dt>${pose.height}</dt><dd id="${id}-height">—</dd></div>
          <div><dt>Body tilt</dt><dd id="${id}-tilt">—</dd></div>
          <div><dt>Foot contacts</dt><dd id="${id}-feet">—</dd></div>
          ${kind === 'g1' ? '<div><dt>Sole pad contacts</dt><dd id="g1-pads">—</dd></div>' : ''}
          <div><dt>${pose.torque}</dt><dd id="${id}-torque">—</dd></div>
        </dl>
        <h3 class="go2-table-title">Joint feedback</h3>
        <div class="go2-joint-scroll" role="region" aria-label="Scrollable ${name} joint feedback" tabindex="0">
          <table>
            <thead>
              <tr>
                <th scope="col">Motor</th>
                <th scope="col">Actual (rad)</th>
                <th scope="col">Target (rad)</th>
                <th scope="col">N·m</th>
              </tr>
            </thead>
            <tbody id="${id}-joints"></tbody>
          </table>
        </div>
        <div class="go2-controller-note">
          <h3>Pose-only embodiment</h3>
          <p>${pose.note}</p>
          <a href="${pose.href}">${pose.link} <i data-icon="arrowUpRight"></i></a>
        </div>
      </section>
    </aside>`
}
