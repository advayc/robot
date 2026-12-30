import { Vector3 } from 'three'
import type { Frame } from './contract'

// Times are in simulation seconds. The trail covers the same flight at 30,
// 60 or 144 Hz and during a replay. Keep room for one interpolated endpoint.
const lifetime = 1.5
const capacity = 240

export class ShuttlePath {
  readonly positions = new Float32Array(3 * capacity)
  readonly colors = new Float32Array(4 * capacity).fill(1)
  readonly exposureStart = new Vector3()
  private times = new Float64Array(capacity)
  private count = 0
  private hits = 0
  private net = false
  private landed = false
  private reversal = 0
  private previous = new Vector3()

  private append(frame: Frame, id: number) {
    const { time, result } = frame
    const i = this.count
    if (i && time <= this.times[i - 1]) return
    // Offline film captures can supply a bare MuJoCo snapshot without a score.
    if (result) {
      if (
        result.episodes !== this.hits ||
        (result.netHit && !this.net) ||
        (result.landing && !this.landed)
      )
        this.reversal = time
      this.hits = result.episodes
      this.net = result.netHit
      this.landed = !!result.landing
    }
    this.times[i] = time
    this.previous.fromArray(frame.geomPos, 3 * id).toArray(this.positions, 3 * i)
    this.count++
  }

  update(id: number, passed: Frame[], frame: Frame, time: number, cork: Vector3) {
    if (!time || (this.count && time < this.times[this.count - 1])) {
      this.count = this.hits = this.reversal = 0
      this.net = this.landed = false
    }

    // Only keep actual simulation samples. Replace the fractional endpoint
    // on every draw instead of accumulating display-dependent positions.
    let skip = Math.max(0, this.count + passed.length + 2 - capacity)
    while (skip < this.count && time - this.times[skip] > lifetime) skip++
    if (skip) {
      this.positions.copyWithin(0, 3 * skip, 3 * this.count)
      this.times.copyWithin(0, skip, this.count)
      this.count -= skip
    }
    for (const sample of passed) this.append(sample, id)
    this.append(frame, id)
    let n = this.count
    if (time > frame.time) {
      cork.toArray(this.positions, 3 * n)
      this.times[n++] = time
    }
    for (let i = 0; i < n; i++) this.colors[4 * i + 3] = (1 - (time - this.times[i]) / lifetime) ** 2

    // The shutter must not join opposite sides of a hit. Shorten the
    // exposure to the outbound segment when the contact is still visible.
    const start = Math.max(time - 1 / 72, this.reversal)
    let i = n - 1
    while (i && this.times[i - 1] >= start) i--
    this.exposureStart.fromArray(this.positions, 3 * i)
    if (i && this.times[i] - this.times[i - 1] < 0.025) {
      const fraction = (this.times[i] - start) / (this.times[i] - this.times[i - 1])
      this.exposureStart.lerp(this.previous.fromArray(this.positions, 3 * (i - 1)), fraction)
    }
    return n
  }
}
