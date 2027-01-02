import { PoseEditor } from './pose-editor'
import type { Stage } from './scene/stage'
import { Teacher, type Lesson, printLessons, readLessons, validateLesson } from './model/teaching'
import type { Client } from './model/client'
import type { Skill } from './model/types'
import { parse, conditional } from './model/commands'
import { checkRoutine } from './model/routines'
import { names } from './model/types'
import { allowed } from './sim/director'
import type { World } from './sim/physics'
import { labels, startCommands } from './catalog'
import { byId, button, errorText, field, icon, makeButton, message } from './ui'

const KEY = 'robot.training.v1'
const simple: Skill[] = [
  'wave',
  'salute',
  'route',
  'tower',
  'march',
  'tiptoe',
  'look',
  'dance',
  'tap',
  'bow',
  'sit',
  'stand',
  'shake',
  'pushup',
  'sort',
  'open',
  'close',
  'forward',
  'back',
  'spin',
  'left',
  'right',
  'slideLeft',
  'slideRight',
]
const hints = {
  biped: 'Start the welcome ceremony',
  quad: 'Check the doors',
  spot: 'Time for a trick',
  arms: 'Pack my order',
}

export class Lessons {
  teacher: Teacher
  private editing = false
  private editor: PoseEditor
  world!: World
  private base: Client
  private action = byId<HTMLSelectElement>('action')
  private study = byId<HTMLInputElement>('cue')
  private file = byId<HTMLInputElement>('file')
  private plan = field('routine')
  private adapting = false
  private available = false
  private lastSaved?: string | null
  private demo: (text: string) => void
  private camera: () => Uint8Array
  constructor(stage: Stage, model: Client, run: (text: string) => void, camera: () => Uint8Array) {
    this.editor = new PoseEditor(stage)
    this.base = model
    this.teacher = new Teacher(model)
    this.demo = run
    this.camera = camera
    byId('teach-form').onsubmit = (e) => {
      e.preventDefault()
      void this.handle(() => this.learn())
    }
    this.action.onchange = () => this.showFields()
    button('copy').onclick = () => (this.plan.value = field('prompt').value)
    button('export').onclick = () => this.download(printLessons(this.teacher.lessons))
    button('revert').onclick = () =>
      void this.handle(async () => {
        const response = await fetch(import.meta.env.BASE_URL + 'model/policy.onnx')
        if (!response.ok) throw new Error('The original file is missing. Reload the site.')
        await this.base.replace(new Uint8Array(await response.arrayBuffer()))
        byId('model-name').textContent = 'Using the built-in policy'
        button('revert').hidden = true
        message('file-result', 'Restored the original policy. Your browser examples are still active.')
      }, true)
    button('import').onclick = () => this.file.click()
    this.file.onchange = () => {
      const file = this.file.files?.[0]
      this.file.value = ''
      if (file) void this.handle(() => this.upload(file), true)
    }
  }
  async initialize() {
    await this.base.ready
    let local: string | null = null
    try {
      local = localStorage.getItem(KEY)
      if (local?.trim()) {
        const lessons = readLessons(local)
        await this.teacher.train(lessons)
        if (lessons.length !== this.teacher.lessons.length)
          throw Error('Two saved examples now have the same cue. Download the original to rename one.')
      }
      this.lastSaved = local
    } catch (e) {
      const original = local
      if (original)
        byId('saved').before(
          makeButton('Download original lessons', 'text', () => this.download(original)),
        )
      message('file-result', 'Could not restore local training. ' + errorText(e), true)
    }
    this.refresh()
  }
  bind(world: World) {
    this.world = world
    this.editor.bind(world)
    byId('student').textContent = names[world.kind]
    this.study.placeholder = hints[world.kind]
    this.study.value = ''
    this.plan.placeholder = startCommands[world.kind]
    this.plan.value = ''
    this.action.replaceChildren(
      new Option('A custom routine', 'plan'),
      new Option('A new joint movement', 'motion'),
    )
    for (const key of simple.filter((s) => allowed(world.kind).includes(s)))
      this.action.add(new Option(labels[key], key))
    this.showFields()
    this.refresh()
    message('teach-outcome', '')
  }
  availableForTraining(on: boolean) {
    this.available = on
    this.editor.active(this.available && this.editing && this.action.value === 'motion')
    for (const id of ['learn', 'import', 'revert']) button(id).disabled = !on || this.adapting
    byId('saved')
      .querySelectorAll('button')
      .forEach((b) => (b.disabled = !on || this.adapting))
  }
  teach(on: boolean) {
    this.editing = on
    this.showFields()
  }
  tick(now: number) {
    this.editor.tick(now)
  }
  private showFields() {
    byId('pose-editor').hidden = this.action.value !== 'motion'
    this.editor.active(this.editing && this.available && this.action.value === 'motion')
    byId('sequence').hidden = this.action.value !== 'plan'
    this.plan.required = this.action.value === 'plan'
  }
  private async handle(action: () => Promise<void>, files = false) {
    if (this.adapting || !this.available) return
    this.adapting = true
    this.availableForTraining(this.available)
    const id = files ? 'file-result' : 'teach-outcome'
    message(id, 'Training locally…')
    try {
      await action()
    } catch (e) {
      message(id, errorText(e), true)
    } finally {
      this.adapting = false
      this.availableForTraining(this.available)
    }
  }
  private async store(data: readonly Lesson[]) {
    await this.teacher.train(data)
    this.refresh()
    // Never overwrite a failed restore or another tab's newer lessons.
    const next = data.length ? printLessons(this.teacher.lessons) : null
    try {
      if (this.lastSaved === localStorage.getItem(KEY)) {
        if (next === null) localStorage.removeItem(KEY)
        else localStorage.setItem(KEY, next)
        this.lastSaved = next
        return
      }
    } catch {
      throw new Error('Browser storage is unavailable. Export these examples before leaving this page.')
    }
    throw new Error(
      'The saved file is out of sync. Your changes are in this tab only. Export them before reloading.',
    )
  }
  private async learn() {
    const w = this.world
    const entry = validateLesson({
      robot: w.kind,
      phrase: this.study.value,
      ...(this.action.value === 'plan'
        ? { plan: this.plan.value }
        : this.action.value === 'motion'
          ? { motion: this.editor.demonstration() }
          : { skill: this.action.value as Skill }),
    })
    if (entry.plan) {
      const branch = conditional(entry.plan)
      const plans = branch
        ? [branch.predicate, branch.yes, ...(branch.no ? [branch.no] : [])]
        : [entry.plan]
      for (const clause of plans.flatMap((plan) => parse(plan))) {
        if (clause.routine) checkRoutine(clause.routine, w.kind, w.m.nu)
        const d = await this.base.predict({
          text: clause.routine?.prompt ?? clause.text,
          robot: w.kind,
          pose: w.pose,
          pixels: this.camera(),
          basic: true,
        })
        if (
          d.confidence < 0.5 ||
          !allowed(w.kind).includes(d.skill) ||
          (clause.routine && d.skill !== clause.routine.skill)
        )
          throw new Error('Try rewording “' + clause.text + '” before training.')
        if (
          clause.avoid &&
          (d.skill !== 'go' || (!branch && !d.objects.some((p) => p.color === clause.avoid)))
        )
          throw new Error('Name a visible keep-clear marker and a different destination in that routine.')
        if (!branch && d.references.some((name, i) => name && !d.targets[i]))
          throw new Error('That routine refers to a target outside this scene.')
      }
    }
    if (w !== this.world) throw new Error('The robot changed. Check your example and try again.')
    await this.store([...this.teacher.lessons, entry])
    this.study.value = ''
    message('teach-outcome', 'Trained on “' + entry.phrase + '”. Select your example below to run it.')
  }
  private refresh() {
    if (!this.world) return
    const list = byId('saved'),
      all = this.teacher.lessons
    button('export').disabled = !all.length
    list.replaceChildren()
    for (const row of all) {
      if (row.robot !== this.world.kind) continue
      const line = document.createElement('div')
      line.className = 'saved-row'
      const run = makeButton(row.phrase, 'saved-run', () => this.demo(row.phrase))
      const target = document.createElement('small')
      target.textContent = row.motion
        ? row.motion.poses.length + '-pose movement · ' + row.motion.joints.length + ' joints'
        : (row.plan ?? labels[row.skill!])
      run.append(target)
      const remove = makeButton(
        '',
        'icon',
        () =>
          void this.handle(async () => {
            await this.store(all.filter((x) => x !== row))
            message('teach-outcome', 'Removed “' + row.phrase + '”.')
          }),
      )
      remove.append(icon('trash2'))
      remove.title = 'Remove “' + row.phrase + '”'
      remove.setAttribute('aria-label', remove.title)
      line.append(run, remove)
      list.append(line)
    }
    if (!list.children.length) {
      const empty = document.createElement('p')
      empty.className = 'explain'
      empty.textContent = 'No examples yet for ' + names[this.world.kind] + '.'
      list.append(empty)
    }
    this.availableForTraining(this.available)
  }
  private download(text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'robot-examples.jsonl'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  private async upload(file: File) {
    if (file.size > 8 * 1024 * 1024)
      throw new Error('Choose your small policy.onnx or examples.jsonl file, up to 8 MB.')
    if (file.name.toLowerCase().endsWith('.onnx')) {
      message('file-result', 'Checking the policy…')
      await this.base.replace(new Uint8Array(await file.arrayBuffer()))
      byId('model-name').textContent = 'Using ' + file.name + ' for this session'
      button('revert').hidden = false
      message('file-result', 'Policy loaded. Local examples take priority.')
    } else if (file.name.toLowerCase().endsWith('.jsonl')) {
      const entries = readLessons(await file.text())
      await this.store([...this.teacher.lessons, ...entries])
      message(
        'file-result',
        'Trained on ' + entries.length + ' imported example' + (entries.length === 1 ? '' : 's') + '.',
      )
    } else throw new Error('Choose a JSONL or ONNX file.')
  }
}
