import type { Frame } from './contract'

// The worker samples the solver at 120 Hz, but message delivery is bursty.
// Keep a two-sample cushion so a display frame can fall between real poses.
const interval = 1 / 120
export class RallyPlayback {
  private frames: Frame[] = []
  private time = 0
  private lastDraw = 0

  clear() {
    this.frames.length = 0
    this.time = 0
    this.lastDraw = 0
  }

  push(frame: Frame) {
    if (frame.time <= (this.frames.at(-1)?.time ?? -1)) this.clear()
    this.frames.push(frame)
    if (this.frames.length > 8) this.frames.shift()
  }

  sample(now: number, rate: number) {
    const frames = this.frames
    const newest = frames.at(-1)
    if (!newest) return
    const dt = Math.max(0, (now - this.lastDraw) * 0.001) * rate
    this.lastDraw = now
    const earliest = Math.max(newest.time - 4 * interval, frames[0].time)
    if (this.time < earliest || dt > 0.08)
      this.time = Math.max(this.time, earliest, newest.time - 2 * interval)
    else {
      // Return gently to the buffer centre after a missed display frame.
      const available = newest.time - this.time - dt
      const correction = Math.min(0.07 * dt, Math.max(-0.1 * dt, (available - 2 * interval) * dt * 4))
      this.time = Math.min(newest.time, this.time + dt + correction)
    }
    while (frames[1]?.time <= this.time) frames.shift()
    const [a, b] = frames
    return { a, b, fraction: b ? (this.time - a.time) / (b.time - a.time) : 0 }
  }
}
