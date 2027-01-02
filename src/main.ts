import './styles.css'
import { setupTheme } from './site/theme'
import { voiceInput } from './voice'
import './embodiments/workbench.css'
import type { PoseKind, PoseSession } from './embodiments/main'
import { Stage, type View } from './scene/stage'
import { Director } from './sim/director'
import { Client } from './model/client'
import { names, type Decision } from './model/types'
import { loadWorld } from './sim/load'
import type { Robot, World } from './sim/physics'
import type { Clause } from './model/commands'
import { isStop } from './model/phrasing'
import { Recording } from './recording'
import { Playback } from './playback'
import { Inspector } from './inspection'
import { Lessons } from './lessons'
import { ControllerPanel } from './locomotion-panel'
import { CommandLibrary } from './command-library'
import { demos, descriptions, labels, startCommands } from './catalog'
import { all, button, byId, errorText, field, icon, message, mountIcons, pressed, setIcon } from './ui'

mountIcons()
const prompt = field('prompt')
const speed = byId<HTMLSelectElement>('speed')
const quality = byId<HTMLInputElement>('quality')
const robots = all<HTMLButtonElement>('[data-robot]')
const panels = all<HTMLButtonElement>('[data-panel]')
const cameras = all<HTMLButtonElement>('[data-view]')
type SelectionMode = 'initial' | 'select' | 'tour'
type Panel = 'library' | 'commands' | 'guide' | 'inspect' | 'teach'
type State = keyof typeof statusText
class Redirected extends Error {}

const statusText = {
  loading: 'Loading',
  ready: 'Ready',
  running: 'Running',
  paused: 'Paused',
  done: 'Complete',
  error: 'Check input',
  stopped: 'Stopped',
  unavailable: 'Unavailable',
}

function reportStartup(text: string) {
  byId('loading').hidden = false
  byId('loading').querySelector<HTMLElement>('.loader')!.hidden = true
  byId('load-text').textContent = text
  byId('status').dataset.state = 'unavailable'
  byId('status').textContent = statusText.unavailable
  message('problem', text, true)
}

class Lab {
  private stage!: Stage
  private inspector!: Inspector
  private lessons!: Lessons
  private voice = voiceInput((text) => {
    this.edit(text)
    this.submitInstruction()
  })
  private world?: World
  private driver!: Director
  private playback!: Playback
  private generation = 0
  private running = false
  private controllerTrial = false
  private activeInstruction = ''
  private queuedInstruction?: string
  private recording?: Recording
  private isLoading = false
  private panel: Panel = 'commands'
  private robot: Robot = 'biped'
  private activePose?: PoseKind
  private poseStarting = false
  private poseWorkbench?: typeof import('./embodiments/workbench')
  private poseSessions: Partial<Record<PoseKind, PoseSession>> = {}
  private variant: 4 | 6 = 4
  private languageReady = false
  private library = new CommandLibrary((text) => this.quickRun(text))
  private touring = false
  private motion = ''
  private phase = ''
  private captureRequested = false
  private pendingFrame?: number
  private tourStep = 0
  private controller = new ControllerPanel(
    () => this.world,
    () => this.available,
    (run) => void this.runControllerTrial(run),
  )
  private get loaded() {
    return !!this.world && this.languageReady
  }
  private get available() {
    return !this.isLoading && !this.running && this.loaded && !this.activePose
  }

  async start() {
    this.register()
    const robot = new URLSearchParams(location.search).get('robot')
    if (robot === 'go2' || robot === 'g1') return this.openPose(robot)
    const first = robot === 'quad' || robot === 'spot' || robot === 'arms' ? robot : 'biped'
    await this.change(first, 'initial')
  }

  private state(status: State) {
    const statusEl = byId('status')
    statusEl.dataset.state = status
    statusEl.textContent = statusText[status]
    const active = this.running || this.touring
    const recover = this.available && !!this.driver.arms.recovery
    button('release-grips').hidden = !recover
    byId('examples').hidden =
      recover || (active && (byId('moves').hidden || this.touring || this.controllerTrial))
    this.library.updateMoves(this.available && !recover, !!this.driver?.arms.held)
    byId('workspace-actions').hidden = active
    this.instructionControls()
    button('speak').disabled =
      !this.available && !(this.running && !this.touring && !this.controllerTrial)
    if (button('speak').disabled) this.voice.cancel()
    button('stop').hidden = !active
    button('pause').disabled = !this.running
    button('save-run').disabled = !this.recording?.completed || !this.available
    button('tour').disabled = !this.available
    button('tour').hidden = this.touring
    button('clear').disabled = this.touring || this.controllerTrial
    prompt.readOnly = this.touring || this.controllerTrial
    for (const id of ['reset', 'shuffle', 'variant']) button(id).disabled = this.isLoading || !this.loaded
    robots.forEach((el) => (el.disabled = this.isLoading || this.poseStarting))
    for (const kind of ['go2', 'g1'])
      button('select-' + kind).disabled = this.isLoading || this.poseStarting
    panels.forEach((el) => {
      if (el.closest('#bar') || el.id === 'train') el.disabled = !!this.activePose || !this.loaded
    })
    all<HTMLButtonElement>('.example').forEach((el) => (el.disabled = !this.available))
    button('more').disabled = !this.available
    this.lessons?.availableForTraining(this.available)
    this.controller.refresh()
    setIcon('pause', status === 'paused' ? 'play' : 'pause', status === 'paused' ? 'Resume' : 'Pause')
  }

  private selectPoseInUrl(kind?: PoseKind) {
    const url = new URL(location.href)
    if (kind) url.searchParams.set('robot', kind)
    else if (['go2', 'g1'].includes(url.searchParams.get('robot') ?? '')) url.searchParams.delete('robot')
    history.replaceState(history.state, '', url)
    byId('research-body-switcher').hidden = !kind
    const simulatorLink = byId('nav-simulator'),
      researchLink = byId('nav-research')
    if (kind) {
      simulatorLink.removeAttribute('aria-current')
      researchLink.setAttribute('aria-current', 'location')
    } else {
      researchLink.removeAttribute('aria-current')
      simulatorLink.setAttribute('aria-current', 'page')
    }
  }

  private async openPose(kind: PoseKind) {
    if (this.isLoading || this.poseStarting || (this.activePose === kind && this.poseSessions[kind]))
      return
    this.cancel()
    if (this.stage) this.show('commands', false)
    const previous = this.activePose
    this.activePose = kind
    this.poseStarting = true
    this.selectPoseInUrl(kind)
    byId('loading').hidden = false
    this.state('loading')
    try {
      // Keep switches between mounted sessions synchronous.
      this.poseWorkbench ??= await import('./embodiments/workbench')
      if (!byId(kind + '-stage')) {
        byId('rail').insertAdjacentHTML('afterend', this.poseWorkbench.poseMarkup(kind))
        mountIcons()
      }
      if (previous) {
        this.poseSessions[previous]?.suspend()
        byId(previous + '-stage').hidden = true
        byId(previous + '-rail').hidden = true
      }
      byId('viewer').hidden = true
      byId('rail').hidden = true
      byId(kind + '-stage').hidden = false
      byId(kind + '-rail').hidden = false
      robots.forEach((el) => pressed(el, false))
      for (const pose of ['go2', 'g1']) pressed(button('select-' + pose), pose === kind)
      byId(kind + '-loading').hidden = false
      this.poseSessions[kind] ??= await this.poseWorkbench.mountPoseLab(kind)
      this.poseSessions[kind].activate()
    } catch (e) {
      const notice = byId(kind + '-error')
      if (!notice) {
        // A failed module import can be cached until the next navigation.
        const retry = document.createElement('a')
        retry.href = location.href
        retry.textContent = 'Try again'
        this.activePose = previous
        this.selectPoseInUrl(previous)
        if (!previous && !this.loaded) await this.change('biped', 'initial')
        const id = previous ? previous + '-error' : 'problem'
        const problem = previous || this.loaded ? '' : byId(id).textContent + ' '
        message(id, problem + 'Could not load pose controls. ', true)
        byId(id).append(retry)
        return
      }
      notice.textContent = errorText(e)
      notice.hidden = false
      const status = byId(kind === 'go2' ? 'model-state' : 'g1-state')
      status.dataset.state = 'error'
      status.textContent = 'Unavailable'
      for (const control of ['stand', 'crouch', 'pause', 'reset'])
        button(kind + '-' + control).disabled = true
    } finally {
      byId('loading').hidden = true
      const loading = byId(kind + '-loading')
      if (loading) loading.hidden = true
      this.poseStarting = false
      this.state(this.activePose || this.loaded ? 'ready' : 'unavailable')
      if (matchMedia('(max-width:800px)').matches) window.scrollTo(0, 0)
    }
  }

  private leavePose() {
    const active = this.activePose
    if (!active) return
    this.poseSessions[active]?.suspend()
    this.activePose = undefined
    this.selectPoseInUrl()
    byId(active + '-stage').hidden = true
    byId(active + '-rail').hidden = true
    byId('viewer').hidden = false
    byId('rail').hidden = false
    for (const pose of ['go2', 'g1']) pressed(button('select-' + pose), false)
    this.stage?.resize()
  }

  private async change(kind: Robot, mode: SelectionMode = 'select', variant = this.variant) {
    this.leavePose()
    if (!this.stage) this.setupSimulator()
    if (mode !== 'tour') this.cancel()
    this.isLoading = true
    this.state('loading')
    byId('loading').hidden = false
    message('problem', '')
    byId('progress').hidden = true

    // Start the worker before mounting the scene. Wait for both before allowing a retry.
    const retryModel = !this.languageReady && this.world?.kind === kind
    const [language, scene] = await Promise.allSettled([
      this.languageReady ? undefined : this.lessons.initialize(),
      retryModel ? undefined : this.mountRobot(kind, mode, variant),
    ])
    this.languageReady = language.status === 'fulfilled'
    this.isLoading = false
    byId('loading').hidden = true
    if (scene.status === 'rejected' || !this.languageReady) {
      if (mode === 'tour') this.cancel()
      robots.forEach((el) => pressed(el, el.dataset.robot === this.world?.kind))
      if (document.body.classList.contains('expanded')) this.full()
      this.show('commands', false)
      const target = kind === 'quad' ? 'Quadruped with ' + variant + ' servos' : names[kind]
      const problem = this.languageReady
        ? 'Could not load ' + target + '. Check your connection and try again.'
        : 'Could not load the language model. Select a robot to try again.'
      message('problem', problem, true)
    }
    this.state(this.loaded ? 'ready' : 'unavailable')
  }

  private async mountRobot(kind: Robot, mode: SelectionMode, variant: 4 | 6) {
    const w = await loadWorld(kind, variant, (world) => this.stage.mount(world))
    this.recording = undefined
    this.robot = kind
    this.variant = variant
    const url = new URL(location.href)
    if (mode === 'select' || (mode === 'initial' && url.searchParams.has('robot'))) {
      url.searchParams.set('robot', kind)
      if (mode === 'select') url.searchParams.delete('command')
      history.replaceState(history.state, '', url)
    }
    byId('name').textContent = names[kind]
    byId('description').textContent = descriptions[kind]
    button('variant').hidden = kind !== 'quad'
    const switchTo = this.variant === 4 ? 6 : 4
    button('variant').querySelector('span')!.textContent = this.variant + ' servos'
    button('variant').title = 'Switch to ' + switchTo + ' servos'
    button('variant').setAttribute(
      'aria-label',
      this.variant + ' servos. Switch to ' + switchTo + ' servos',
    )
    button('trail').hidden = kind === 'arms'
    robots.forEach((el) => pressed(el, el.dataset.robot === kind))
    for (const pose of ['go2', 'g1']) pressed(button('select-' + pose), false)
    this.library.reset(kind, this.variant)
    button('map').toggleAttribute('data-draggable', kind !== 'arms')
    button('map').title = kind === 'arms' ? 'Switch cameras' : 'Drag a marker or click to switch cameras'
    // A lesson can prefill an example. Only an explicit Run starts motion.
    const command = mode === 'initial' ? url.searchParams.get('command') : null
    this.input(command?.trim() && command.length <= prompt.maxLength ? command : startCommands[kind])
    message('answer', '')
    this.world?.dispose()
    this.world = w
    this.playback = new Playback(w, this.requestFrame)
    this.playback.speed = Number(speed.value)
    this.driver = new Director(w, this.lessons.teacher)
    this.inspector.bind(w)
    this.lessons.bind(w)
    this.view()
    this.stage.render(performance.now())
    byId('loading').hidden = true
  }

  private reset(shuffle: boolean) {
    const w = this.world
    if (!w || this.isLoading || !this.languageReady) return
    this.cancel()
    let cubes
    if (shuffle && w.kind === 'arms') {
      const lanes = [-0.145, 0, 0.145]
      cubes = Array.from({ length: 3 }, () => {
        const y = lanes.splice(Math.floor(Math.random() * lanes.length), 1)[0]
        return { x: -0.105 + (Math.random() - 0.5) * 0.041, y: y + (Math.random() - 0.5) * 0.018 }
      })
    }
    this.recording = undefined
    w.reset(cubes)
    this.library.reset(w.kind, this.variant)
    this.driver = new Director(w, this.lessons.teacher)
    this.lessons.teach(false)
    this.stage.reset(shuffle)
    this.inspector.reset()
    this.view()
    this.state('ready')
    this.lessons.teach(this.panel === 'teach')
    byId('progress').hidden = true
    message('problem', '')
    message('answer', '')
  }

  private instructionControls() {
    const redirect = this.running && !this.touring && !this.controllerTrial
    const el = button('run')
    const text = prompt.value.trim()
    const interrupt = redirect && isStop(text)
    const label = redirect ? 'Redirect' : 'Run'
    if (el.textContent?.trim() !== label) el.replaceChildren(icon('play'), document.createTextNode(label))
    el.title = redirect ? 'Replace the remaining instruction at a movement boundary' : ''
    el.hidden =
      this.touring ||
      this.controllerTrial ||
      interrupt ||
      (redirect && (!text || text === (this.queuedInstruction ?? this.activeInstruction)))
    el.disabled = redirect
      ? !text || text === (this.queuedInstruction ?? this.activeInstruction)
      : !this.available || !text
  }
  private submitInstruction() {
    this.voice.cancel()
    if (this.controllerTrial) return
    if (this.running && !this.touring) {
      const text = prompt.value.trim()
      if (isStop(text)) return this.cancel()
      if (!text || text === (this.queuedInstruction ?? this.activeInstruction)) return
      this.queuedInstruction = text
      this.instructionControls()
      message(
        'answer',
        this.playback.paused
          ? 'New instruction queued. Resume to redirect at the next movement boundary.'
          : 'New instruction queued. I will redirect at the next movement boundary.',
      )
    } else void this.run()
  }
  private input(value: string) {
    prompt.value = value
    prompt.style.height = 'auto'
    if (prompt.scrollHeight > 0) prompt.style.height = Math.min(130, prompt.scrollHeight) + 'px'
    this.instructionControls()
  }
  private edit(value: string) {
    this.voice.cancel()
    this.input(value)
    if (this.available && byId('status').dataset.state === 'error') {
      message('problem', '')
      message('answer', '')
      this.state('ready')
    }
  }
  private show(panel: Panel, scroll = true) {
    this.voice.cancel()
    const previous = this.panel
    this.panel = panel
    for (const el of all('#rail .pane')) el.hidden = el.id !== panel
    panels.forEach((btn) => {
      if (btn.closest('#bar')) pressed(btn, btn.dataset.panel === panel)
    })
    byId('rail').scrollTop = 0
    this.inspector.inspect(panel === 'inspect')
    if (panel === 'inspect') this.requestFrame()
    this.lessons.teach(panel === 'teach')
    if (panel === 'commands') {
      this.input(prompt.value)
      if (previous === 'library') button('more').focus({ preventScroll: true })
    }
    if (panel === 'library') this.library.open()
    if (scroll && matchMedia('(max-width:800px)').matches) {
      const top = byId('viewer').offsetTop
      if (window.scrollY > top) window.scrollTo(0, top)
    }
  }
  private view(value?: View) {
    if (value) this.stage.setView(value)
    button('map').setAttribute(
      'aria-label',
      this.stage.view === 'top' ? 'Switch to orbit camera' : 'Switch to overhead camera',
    )
    byId('viewer').classList.toggle('closeup', this.robot === 'arms' && this.stage.view === 'follow')
    cameras.forEach((el) => pressed(el, el.dataset.view === this.stage.view))
  }
  private full() {
    const active = document.body.classList.toggle('expanded')
    setIcon('full', active ? 'minimize' : 'maximize', active ? 'Exit expanded view' : 'Expand viewer')
    if (!active) window.scrollTo(0, 0)
    this.stage.resize()
  }
  private pause() {
    if (!this.running) return
    this.playback.paused = !this.playback.paused
    if (this.playback.paused) {
      // Flush the last pose even if the inspector was throttled on that tick.
      this.captureRequested = true
      this.requestFrame()
    }
    this.state(this.playback.paused ? 'paused' : 'running')
  }
  private cancel() {
    this.voice.cancel()
    const interrupted = this.running || this.touring
    this.generation++
    this.queuedInstruction = undefined
    this.activeInstruction = ''
    this.playback?.cancel()
    this.running = false
    this.controllerTrial = false
    this.touring = false
    byId('film-status').hidden = true
    if (interrupted) {
      message('answer', this.driver?.arms.recovery ?? '')
      this.state('stopped')
      this.progress('Stopped', '')
    }
  }
  private progress(activity: string, phase: string) {
    byId('progress').hidden = false
    if (byId('activity').textContent !== activity) byId('activity').textContent = activity
    if (byId('phase').textContent !== phase) byId('phase').textContent = phase
  }
  private quickRun(text: string) {
    if (!this.available) return
    this.show('commands')
    this.input(text)
    void this.run()
  }
  private onDecision = (d: Decision, clause: Clause, index: number, total: number) => {
    this.inspector.decision(d, clause.label)
    this.motion = d.movement
      ? 'Learned movement'
      : d.program
        ? 'Learned routine'
        : (clause.label ?? labels[d.skill])
    const goal = d.targets[0]?.color
    this.phase = [total > 1 ? 'Step ' + (index + 1) + ' of ' + total : '', goal]
      .filter(Boolean)
      .join(' · ')
    this.progress(this.motion, this.phase)
  }
  private async run(): Promise<boolean> {
    const w = this.world
    if (!w || !this.available) return false
    const instruction = prompt.value.trim()
    this.activeInstruction = instruction
    const token = ++this.generation
    const check = () => {
      if (token !== this.generation) throw new DOMException('Interrupted', 'AbortError')
      if (this.queuedInstruction) throw new Redirected()
    }
    const recording = new Recording(w, instruction)
    this.recording = recording
    this.playback.onStep = (phase) => recording.sample(phase)
    this.running = true
    this.playback.label = ''
    this.motion = ''
    this.phase = ''
    if (matchMedia('(max-width:800px)').matches && document.activeElement === prompt) prompt.blur()
    this.state('running')
    this.progress('Reading instruction…', '')
    message('problem', '')
    message('answer', '')
    const start = w.time
    try {
      const actions = await this.driver.run(instruction, {
        camera: () => this.inspector.capture(),
        answer: (text) => message('answer', text),
        detail: (crop) => this.stage.sense(crop),
        observe: (o) => recording.observe(o, this.stage.markers),
        motor: (d, move) => recording.motor(d, move),
        check,
        onDecision: this.onDecision,
        learnedMotion: (d, clause, io) =>
          this.controller.execute(w, d, clause, {
            ...io,
            play: (frames) => {
              io.check?.()
              // The controller supplies its own label, including the live backend.
              this.motion = ''
              return this.playback.playControl(frames)
            },
          }),
        play: (frames) => {
          check()
          return this.playback.play(frames)
        },
      })
      check()
      this.running = false
      recording.completed = !!actions && w.time > start
      const answered = w.time === start && !byId('answer').hidden
      if (!this.touring && actions) this.library.completed(instruction, this.driver, answered)
      this.state(actions ? 'done' : 'stopped')
      if (answered) byId('progress').hidden = true
      else
        this.progress(
          actions ? actions + ' action' + (actions > 1 ? 's' : '') + ' completed' : 'Stopped',
          (w.time - start).toFixed(2) + ' s',
        )
      return true
    } catch (e) {
      if (token !== this.generation) return false
      this.running = false
      if (e instanceof Redirected && this.queuedInstruction) {
        const next = this.queuedInstruction
        this.queuedInstruction = undefined
        this.input(next)
        // No reset: preserve the actual pose, carried object and Director context.
        return this.run()
      }
      this.queuedInstruction = undefined
      this.state('error')
      byId('progress').hidden = true
      message('answer', '')
      message('problem', errorText(e), true)
      return false
    } finally {
      if (token === this.generation) {
        this.inspector.capture()
        this.inspector.update(performance.now(), true)
      }
    }
  }

  private async runControllerTrial(
    run: (world: World, io: Pick<import('./sim/director').Output, 'play' | 'check'>) => Promise<void>,
  ) {
    const w = this.world
    if (!w || !this.available) return
    const token = ++this.generation
    const check = () => {
      if (token !== this.generation) throw new DOMException('Interrupted', 'AbortError')
    }
    this.show('commands')
    this.recording = undefined
    this.playback.onStep = undefined
    this.running = true
    this.controllerTrial = true
    this.queuedInstruction = undefined
    this.motion = 'Controller trial'
    this.phase = ''
    message('problem', '')
    message('answer', '')
    this.state('running')
    this.progress('Controller trial', '1 second')
    const start = w.time
    try {
      await run(w, {
        check,
        play: (frames) => {
          check()
          return this.playback.playControl(frames)
        },
      })
      check()
      this.running = false
      this.controllerTrial = false
      this.state('done')
      this.progress('Controller trial complete', (w.time - start).toFixed(2) + ' s')
      message(
        'answer',
        'The imported model completed the bounded simulation trial. This does not establish a locomotion benchmark.',
      )
    } catch (e) {
      if (token !== this.generation) return
      this.running = false
      this.controllerTrial = false
      this.state('error')
      byId('progress').hidden = true
      message('answer', '')
      message('problem', errorText(e), true)
    } finally {
      if (token === this.generation) {
        this.inspector.capture()
        this.inspector.update(performance.now(), true)
      }
    }
  }

  private async tour() {
    if (!this.available) return
    this.touring = true
    this.show('commands')
    for (const [i, shot] of demos.entries()) {
      this.tourStep = i
      await this.change(shot.robot, 'tour')
      if (!this.touring) return
      this.input(shot.prompt)
      byId('film-status').hidden = false
      byId('film-status').querySelector('span')!.textContent =
        this.tourStep + 1 + ' / ' + demos.length + '   ·   ' + shot.prompt
      if (!(await this.run()) || !this.touring) break
    }
    if (!this.touring) return
    this.touring = false
    byId('film-status').hidden = true
    this.state(byId('problem').hidden ? 'done' : 'error')
  }

  private requestFrame = () => {
    if (this.pendingFrame === undefined && !this.activePose && !document.hidden)
      this.pendingFrame = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    this.pendingFrame = undefined
    if (this.activePose || document.hidden) return
    if (this.world && !this.isLoading) {
      if (this.captureRequested) {
        this.captureRequested = false
        this.inspector.capture()
        this.inspector.update(now, true)
      }
      const changed = this.playback.tick(now)
      if (changed) this.stage.sync()
      // A controller can finish between frames. Draw its last pose without
      // overwriting the completion, cancellation or error already on screen.
      if (changed && this.running) {
        const activity = this.motion || this.playback.label
        this.progress(
          activity,
          this.phase || (this.playback.label === activity ? '' : this.playback.label),
        )
      }
      if (changed || this.stage.dirty || this.running || this.panel === 'inspect')
        this.inspector.update(now)
    }
    this.lessons.tick(now)
    this.stage.render(now)
  }

  private setupSimulator() {
    this.stage = new Stage(byId<HTMLCanvasElement>('scene'))
    this.inspector = new Inspector(this.stage)
    this.lessons = new Lessons(
      this.stage,
      new Client(),
      (command) => this.quickRun(command),
      () => this.inspector.capture(),
    )
    this.stage.requestFrame = this.requestFrame
    this.stage.setDark(document.documentElement.dataset.theme === 'dark')
    this.stage.onInteract = () => this.view()
    this.stage.onTargetsChanged = () => (this.captureRequested = true)
    panels.forEach(
      (el) =>
        (el.onclick = () => {
          const next = el.dataset.panel as Panel
          this.show(next === this.panel ? 'commands' : next)
        }),
    )
    cameras.forEach((el) => (el.onclick = () => this.view(el.dataset.view as View)))
    button('variant').onclick = () => {
      void this.change('quad', 'select', this.variant === 4 ? 6 : 4).catch((e) =>
        reportStartup(errorText(e)),
      )
    }
    button('save-run').onclick = () => {
      if (!this.recording?.completed) return
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(this.recording.export())], { type: 'application/json' }),
      )
      const anchor = document.createElement('a')
      anchor.download = 'robot-' + this.robot + '-run.json'
      anchor.href = url
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    }
    this.stage.bindMap(byId<HTMLCanvasElement>('sensor'))
    button('map').onclick = () => this.view(this.stage.view === 'top' ? 'orbit' : 'top')
    button('pause').onclick = () => this.pause()
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return this.requestFrame()
      if (this.running && !this.playback.paused) this.pause()
      if (this.pendingFrame !== undefined) cancelAnimationFrame(this.pendingFrame)
      this.pendingFrame = undefined
    })
    speed.onchange = () => {
      if (this.playback) this.playback.speed = Number(speed.value)
    }
    quality.onchange = () => {
      this.stage.detail = quality.checked
      this.stage.dirty = true
    }
    button('reset').onclick = () => this.reset(false)
    button('shuffle').onclick = () => this.reset(true)
    for (const id of ['trail', 'grid']) {
      button(id).onclick = () => {
        const enabled = button(id).getAttribute('aria-pressed') !== 'true'
        pressed(button(id), enabled)
        if (id === 'grid') this.stage.setGrid(enabled)
        else this.stage.setTrace(enabled)
      }
    }
    button('full').onclick = () => this.full()
    button('release-grips').onclick = () => this.quickRun('Open both grippers')
    button('clear').onclick = () => {
      this.edit('')
      prompt.focus()
    }
    button('stop').onclick = () => this.cancel()
    button('tour').onclick = () =>
      void this.tour().catch((e) => {
        this.cancel()
        message('problem', errorText(e), true)
      })
    button('film-stop').onclick = () => this.cancel()
    prompt.oninput = () => this.edit(prompt.value)
    byId('command-form').onsubmit = (e) => {
      e.preventDefault()
      this.submitInstruction()
    }
    prompt.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        if (prompt.value.trim()) this.submitInstruction()
      }
    }
    byId('scene').addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      this.cancel()
      reportStartup('The 3D display stopped. Reload the page to reinitialize WebGL.')
    })
  }

  private register() {
    setupTheme((dark) => this.stage?.setDark(dark))
    robots.forEach(
      (el) =>
        (el.onclick = () => {
          const kind = el.dataset.robot as Robot
          if (this.isLoading || this.poseStarting) return
          if (this.activePose || !this.loaded || this.robot !== kind || this.touring)
            void this.change(kind).catch((e) => reportStartup(errorText(e)))
        }),
    )
    for (const kind of ['go2', 'g1'] as const)
      button('select-' + kind).onclick = () => void this.openPose(kind)
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
      if (this.activePose) {
        if (this.poseStarting) return
        if (e.target instanceof HTMLElement && e.target.matches('input,select,textarea,button,a')) return
        if (e.key === ' ') {
          if (!button(this.activePose + '-pause').disabled) {
            e.preventDefault()
            button(this.activePose + '-pause').click()
          }
        } else if (e.key.toLowerCase() === 'r' && !button(this.activePose + '-reset').disabled) {
          button(this.activePose + '-reset').click()
        }
        return
      }
      if (!this.stage) return
      if (this.panel === 'commands') this.library.moveKey(e)
      if (e.key === 'Escape') {
        if (this.voice.listening) return this.voice.cancel()
        if (document.body.classList.contains('expanded')) this.full()
        else if (this.panel !== 'commands') this.show('commands')
        else this.cancel()
        return
      }
      if (e.target instanceof HTMLElement && e.target.matches('input,select,textarea,button,a')) return
      if (e.key === ' ') {
        e.preventDefault()
        this.pause()
      }
      if (e.key.toLowerCase() === 'r') this.reset(false)
      if (['1', '2', '3'].includes(e.key))
        this.view((['orbit', 'top', 'follow'] as const)[Number(e.key) - 1])
    })
  }
}

try {
  await new Lab().start()
} catch (e) {
  console.error(e)
  reportStartup(
    'Could not start Robot. ' +
      errorText(e) +
      ' Use a recent browser with WebGL 2 and WebAssembly enabled.',
  )
}
