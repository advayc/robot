import { jointName } from './inspection'
import { button, byId, errorText, message } from './ui'
import {
  fitMovement,
  jointRange,
  maxPoses,
  perform,
  validateDemo,
  type Demonstration,
  type Snapshot,
} from './model/movement'
import { Playback } from './playback'
import { interpolate } from './sim/motion'
import type { World } from './sim/physics'
import type { Stage } from './scene/stage'

/** Show draft targets in an isolated simulation. Discarding a draft leaves
 * the working robot, cube stacks, camera history and clock untouched. */
export class PoseEditor {
  private world?: World
  private draft?: World
  private stage: Stage
  private playback?: Playback
  private joint = byId<HTMLSelectElement>('pose-joint')
  private value = byId<HTMLInputElement>('pose-angle')
  private duration = byId<HTMLSelectElement>('pose-seconds')
  private targets: number[] = []
  private poses: Snapshot[] = []
  private replaying = false
  private edited = false
  private request = 0

  constructor(stage: Stage) {
    this.stage = stage
    this.joint.onchange = () => this.select()
    this.value.oninput = () => {
      if (!this.draft) return
      const i = this.joint.selectedIndex
      this.targets[i] = Number(this.value.value) / this.units
      this.edited = true
      this.move()
    }
    button('pose-add').onclick = () => {
      if (!this.draft || this.poses.length >= maxPoses) return
      this.poses.push({ seconds: Number(this.duration.value), targets: this.targets.slice() })
      this.edited = false
      this.status()
    }
    button('pose-undo').onclick = () => {
      if (!this.draft) return
      if (!this.edited) this.poses.pop()
      this.targets = this.poses.at(-1)?.targets.slice() ?? Array.from(this.draft.neutral)
      this.edited = false
      this.move()
    }
    button('pose-rest').onclick = () => {
      if (!this.draft) return
      this.targets = Array.from(this.draft.neutral)
      this.edited = true
      this.move()
    }
    button('pose-preview').onclick = () => this.preview()
  }

  bind(w: World) {
    this.close()
    this.world = w
    this.poses = []
    this.targets = Array.from(w.neutral)
    this.edited = false
    this.joint.replaceChildren(...w.jointNames.map((j) => new Option(jointName(j), j)))
    this.joint.selectedIndex = w.kind === 'biped' ? 5 : 0
    this.duration.value = '0.8'
  }
  private get units() {
    const w = this.draft!
    return w.m.jnt_type[w.m.actuator_trnid[2 * this.joint.selectedIndex]] === 2 ? 1000 : 180 / Math.PI
  }
  private select() {
    const w = this.draft
    if (!w) return
    const i = this.joint.selectedIndex
    const { low, high } = jointRange(w, i)
    const u = this.units
    this.value.min = String(Math.ceil(low * u))
    this.value.max = String(Math.floor(high * u))
    this.value.step = '1'
    this.value.value = String(Math.round(this.targets[i] * u))
    const label = this.value.value + (u === 1000 ? ' mm' : '°')
    byId('pose-number').textContent = label
    this.value.setAttribute('aria-valuetext', label)
    this.stage.highlight(this.replaying ? -1 : i)
  }
  private status() {
    const n = this.poses.length
    byId('pose-count').textContent = n + ' / ' + maxPoses + ' poses'
    button('pose-add').disabled = this.replaying || n >= maxPoses || (!this.edited && n === 0)
    button('pose-undo').disabled = this.replaying || (!n && !this.edited)
    button('pose-undo').textContent = this.edited ? 'Undo changes' : 'Undo last pose'
    button('pose-preview').disabled = !n || this.edited
    button('pose-preview').textContent = this.replaying ? 'Stop preview' : 'Preview'
    button('pose-rest').disabled = this.replaying
    this.joint.disabled = this.value.disabled = this.duration.disabled = this.replaying
    this.select()
  }
  active(on: boolean) {
    if (!on) {
      this.close()
      return
    }
    if (this.draft || !this.world) return
    this.draft = this.world.sandbox()
    this.playback = new Playback(this.draft, this.stage.requestFrame)
    this.move()
  }
  private close() {
    if (!this.draft) return
    this.request++
    this.playback?.cancel()
    this.replaying = false
    this.draft.dispose()
    this.draft = undefined
    this.playback = undefined
    this.stage.highlight(-1)
    this.stage.sync()
  }
  private move() {
    const w = this.draft
    if (!w) return
    if (w.fallen || this.replaying) w.reset()
    this.replaying = false
    this.status()
    this.play(interpolate(w, this.targets, 0.32, 'Adjust'))
  }
  private play(frames: Generator<string, void, void>) {
    if (!this.playback) return
    const k = ++this.request
    this.playback.cancel()
    message('pose-notice', '')
    this.playback
      .play(frames)
      .then(() => {
        if (k === this.request && this.replaying) {
          this.replaying = false
          this.status()
          message('pose-notice', 'Preview complete. The robot returned to rest.')
        }
      })
      .catch((e) => {
        if (k === this.request) {
          this.replaying = false
          this.status()
          message('pose-notice', errorText(e) + ' Try a smaller joint angle.', true)
        }
      })
  }
  tick(now: number) {
    if (this.draft && this.playback?.tick(now)) this.stage.sync(this.draft)
  }
  demonstration(): Demonstration {
    if (!this.draft) throw new Error('Open the joint editor when the robot is idle.')
    if (this.edited) throw new Error('Add this pose or undo your last change before training.')
    return validateDemo(
      { joints: this.draft.jointNames, neutral: Array.from(this.draft.neutral), poses: this.poses },
      this.draft.kind,
    )
  }
  private preview() {
    if (!this.draft) return
    if (this.replaying) {
      this.move()
      return
    }
    try {
      const fit = fitMovement(this.demonstration())
      this.replaying = true
      this.status()
      this.draft.reset()
      this.play(perform(this.draft, fit))
    } catch (e) {
      message('pose-notice', errorText(e), true)
    }
  }
}
