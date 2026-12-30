import type { Frame } from './contract'

// The worker samples the solver at 120 Hz, but message delivery is bursty.
// Reserve extra poses when planning a return interrupts sample delivery.
const interval = 1 / 120
export class RallyPlayback {
  private frames: Frame[] = []
  private time = 0
  private lastDraw = 0
  private measuredRate = Infinity
  private measureFrom?: Frame
  private gap = 0

  clear() {
    this.frames.length = 0
    this.time = 0
    this.lastDraw = 0
    this.measureFrom = undefined
    this.measuredRate = Infinity
    this.gap = 0
  }

  push(frame: Frame) {
    if (frame.time <= (this.frames.at(-1)?.time ?? -1)) this.clear()
    const previous = this.frames.at(-1)
    if (previous) {
      // Keep the longest recent solver gap, decaying between points of
      // heavy computation. One long pause must not delay the entire game.
      const elapsed = frame.wallSeconds - previous.wallSeconds
      // Recorded poses can carry just their simulation time. Without a
      // positive wall-clock interval, keep the previous buffer estimate.
      if (Number.isFinite(elapsed) && elapsed > 0)
        this.gap = Math.max(this.gap * Math.exp(-elapsed * 0.26), Math.min(0.05, elapsed))
    }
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
    const pace = Math.min(rate, this.measuredRate)
    const dt = Math.max(0, (now - this.lastDraw) * 0.001) * pace
    this.lastDraw = now
    const reserve = Math.max(2 * interval, this.gap * pace)
    const earliest = Math.max(newest.time - reserve - 4 * interval, frames[0].time)
    if (this.time < earliest || dt > 0.08)
      this.time = Math.max(this.time, earliest, newest.time - reserve)
    else {
      // Return gently to the buffer centre after a missed display frame.
      const available = newest.time - this.time - dt
      const correction = Math.min(0.07 * dt, Math.max(-0.1 * dt, (available - reserve) * dt * 4))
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
