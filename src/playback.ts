import type { World } from './sim/physics'
import type { Frames } from './sim/motion'

type Pending = { frames: Frames; resolve: () => void; reject: (e: unknown) => void }
const aborted = () => new DOMException('Playback stopped.', 'AbortError')

/** Keep simulation time independent of display Hz. Never skip physics ticks. */
export class Playback {
  private pending?: Pending
  private remainder = 0
  private last = 0
  private unsyncedSince?: number
  private suspended = false
  speed = 1
  label = ''
  onStep?: (phase: string) => void
  constructor(
    private world: World,
    private requestFrame?: () => void,
  ) {}

  get paused() {
    return this.suspended
  }
  set paused(value: boolean) {
    if (this.suspended === value) return
    this.suspended = value
    if (!value && this.pending) {
      // Paused playback can go without ticks. Keep only the sub-step remainder.
      this.last = performance.now()
      this.requestFrame?.()
    }
  }

  play(frames: Frames) {
    return this.queue(frames, false)
  }
  /** Reuse the remaining physics budget when a short asynchronous controller
   * inference finishes between display frames. */
  playControl(frames: Frames) {
    return this.queue(frames, true)
  }
  private queue(frames: Frames, control: boolean) {
    if (this.pending) throw new Error('Another movement is running.')
    this.last = performance.now()
    return new Promise<void>((resolve, reject) => {
      this.pending = { frames, resolve, reject }
      if (control && !this.paused) {
        if (this.consume()) this.unsyncedSince ??= this.last
      }
      if (!this.paused) this.requestFrame?.()
    })
  }
  cancel() {
    this.pending?.reject(aborted())
    this.pending = undefined
    this.paused = false
    this.label = ''
    this.remainder = 0
  }
  tick(now: number) {
    const since = this.unsyncedSince
    const between = since !== undefined
    // A queued frame's timestamp can predate the first unseen controller update.
    // If a full 60 Hz interval remains in the budget, let more packets run.
    // Later packets don't move the first timestamp, so the next frame can draw.
    if (between && now < since && !this.pending && !this.paused && this.remainder >= this.speed / 60) {
      this.requestFrame?.()
      return false
    }
    this.unsyncedSince = undefined
    if (!this.pending) return between
    const elapsed = Math.min(0.12, Math.max(0, (now - this.last) / 1000))
    this.last = now
    if (this.paused) return between
    this.remainder += elapsed * this.speed
    const advanced = this.consume()
    if (this.pending) this.requestFrame?.()
    return advanced || between
  }
  private consume() {
    const p = this.pending
    if (!p) return false
    let advanced = false
    try {
      const dt = this.world.dt
      while (this.remainder >= dt) {
        const f = p.frames.next()
        if (f.done) {
          this.pending = undefined
          p.resolve()
          return advanced
        }
        this.label = f.value
        this.world.step()
        this.onStep?.(this.label)
        this.remainder -= dt
        advanced = true
        if (this.world.fallen || !Number.isFinite(this.world.pose.z))
          throw new Error('The robot lost its balance. Reset the scene to stand it up.')
      }
    } catch (error) {
      this.pending = undefined
      this.remainder = 0
      p.reject(error)
    }
    return advanced
  }
}
