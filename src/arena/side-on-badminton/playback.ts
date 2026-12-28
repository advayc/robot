import type { Frame } from './contract'

// The worker samples the solver at 120 Hz, but message delivery is bursty.
// Keep a two-sample cushion so a display frame can fall between real poses.
const interval = 1 / 120
export class RallyPlayback {
  private frames: Frame[] = []
  private time = 0
  private lastDraw = 0
  private measuredRate = Infinity
  private measureFrom?: Frame

  clear() {
    this.frames.length = 0
    this.time = 0
    this.lastDraw = 0
    this.measureFrom = undefined
    this.measuredRate = Infinity
  }

  push(frame: Frame) {
    if (frame.time <= (this.frames.at(-1)?.time ?? -1)) this.clear()
    // On a busy device the solver can fall behind the selected speed.
    // Estimate delivered simulation seconds per second over a broad window
    // so bursty messages do not force a sequence of stalls and jumps.
    const start = this.measureFrom
    if (!start) this.measureFrom = frame
    else if (frame.wallSeconds - start.wallSeconds >= 0.2) {
      const measured = (frame.time - start.time) / (frame.wallSeconds - start.wallSeconds)
      this.measuredRate = Number.isFinite(this.measuredRate)
        ? (measured + this.measuredRate) / 2
        : measured
      this.measureFrom = frame
    }
    this.frames.push(frame)
    // Leave room for the extra contact samples alongside the regular frames.
    if (this.frames.length > 16) this.frames.shift()
  }

  sample(now: number, rate: number) {
    const frames = this.frames
    const newest = frames.at(-1)
    if (!newest) return
    const dt = Math.max(0, (now - this.lastDraw) * 0.001) * Math.min(rate, this.measuredRate)
    this.lastDraw = now
    const earliest = Math.max(newest.time - 6 * interval, frames[0].time)
    if (this.time < earliest || dt > 0.08)
      this.time = Math.max(this.time, earliest, newest.time - 2 * interval)
    else {
      // Return gently to the buffer centre after a missed display frame.
      const available = newest.time - this.time - dt
      const correction = Math.min(0.07 * dt, Math.max(-0.1 * dt, (available - 2 * interval) * dt * 4))
      // Leave a little room for the next draw if the worker is late.
      this.time += Math.min(dt + correction, 0.8 * (newest.time - this.time))
    }
    // Preserve the actual path between display frames for trails and blur.
    // A single 60 Hz draw can span both contact and separation.
    let n = 0
    while (frames[n + 1]?.time <= this.time) n++
    const passed = frames.splice(0, n)
    const [a, b] = frames
    return { a, b, passed, fraction: b ? (this.time - a.time) / (b.time - a.time) : 0 }
  }
}
