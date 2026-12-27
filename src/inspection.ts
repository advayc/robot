import { SIZE, halfSpan, type Decision } from './model/types'
import { tcp } from './sim/arms'
import { clamp, type World } from './sim/physics'
import type { Stage } from './scene/stage'
import { byId, makeButton, pressed } from './ui'
import { labels } from './catalog'

const deg = 180 / Math.PI
const fmt = (v: number, precision = 3) =>
  (Math.abs(v) < 0.5 * 10 ** -precision ? 0 : v).toFixed(precision)
const unit = (value: number, linear: boolean) =>
  linear ? fmt(value * 1000, 1) + ' mm' : fmt(value * deg, 1) + '°'
const dir: Record<string, string> = {
  fl: 'Front left',
  fr: 'Front right',
  hl: 'Hind left',
  hr: 'Hind right',
  hx: 'roll',
  hy: 'pitch',
  kn: 'knee',
  knee: 'knee',
  fore: 'front',
  hind: 'rear',
  joint: 'joint',
  finger: 'finger',
}
export function jointName(name: string) {
  return name
    .replace(/_finger_joint(\d)/, '_finger $1')
    .replace(/_joint(\d)/, '_axis $1')
    .split('_')
    .map((s) => dir[s] ?? s)
    .join(' ')
    .replace(/^./, (s) => s.toUpperCase())
}
type Reading = {
  row: HTMLButtonElement
  actual: HTMLElement
  target: HTMLElement
  id: number
  linear: boolean
  low: number
  high: number
}

export class Inspector {
  private raw = byId<HTMLCanvasElement>('raw')
  private map = byId<HTMLCanvasElement>('sensor')
  private pixels = new ImageData(SIZE, SIZE)
  private world!: World
  private rows: Reading[] = []
  private pinned = -1
  private stage: Stage
  private active = false
  private lastRead = -Infinity
  private lastCamera = -Infinity
  private current?: Decision
  constructor(stage: Stage) {
    this.stage = stage
  }
  inspect(enabled: boolean) {
    this.active = enabled
    this.stage.highlight(enabled ? this.pinned : -1)
    this.lastRead = -Infinity
  }
  bind(w: World) {
    this.world = w
    this.pinned = -1
    const arms = w.kind === 'arms'
    byId('lbl-a').textContent = arms ? 'Left height' : 'Position X'
    byId('lbl-b').textContent = arms ? 'Right height' : 'Position Y'
    byId('lbl-c').textContent = arms ? 'Contacts' : 'Heading'
    const list = byId('joints')
    list.replaceChildren()
    this.rows = w.jointNames.map((name, i) => {
      const id = w.m.actuator_trnid[i * 2],
        j = w.m.jnt_qposadr[id],
        linear = w.m.jnt_type[id] === 2
      const low = w.m.jnt_range[2 * id],
        high = w.m.jnt_range[2 * id + 1]
      const row = makeButton('', 'joint', () => {
        this.pinned = this.pinned === i ? -1 : i
        this.rows.forEach(({ row }, k) => pressed(row, k === this.pinned))
        this.stage.highlight(this.pinned)
      })
      const label = document.createElement('span'),
        target = document.createElement('span'),
        actual = document.createElement('span')
      label.textContent = jointName(name)
      target.className = actual.className = 'reading'
      row.append(label, target, actual)
      pressed(row, false)
      for (const event of ['pointerenter', 'focus'])
        row.addEventListener(event, () => this.stage.highlight(i))
      for (const event of ['pointerleave', 'blur'])
        row.addEventListener(event, () => this.stage.highlight(this.pinned))
      list.append(row)
      return { row, actual, target, id: j, linear, low, high }
    })
    this.reset()
  }
  reset() {
    this.current = undefined
    byId('last-decision').textContent = 'Run a command to see the policy’s output.'
    this.lastRead = -Infinity
    this.capture()
    this.update(performance.now(), true)
  }
  decision(d: Decision, routine?: string) {
    this.current = d
    const info = d.movement ? 'Learned movement' : d.program ? 'Learned routine' : labels[d.skill]
    const targets = d.targets
      .filter(Boolean)
      .map((t) => t!.color)
      .join(' → ')
    const motor =
      ['go', 'between', 'face', 'home'].includes(d.skill) && this.world.kind !== 'arms' ? d.motor : ''
    const source = d.personal ? 'Local example' : 'Model score ' + Math.round(d.confidence * 100) + '%'
    byId('last-decision').textContent = [
      routine && routine !== info ? routine : '',
      info,
      targets,
      motor,
      source,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  capture() {
    const pixels = this.stage.sense()
    for (let i = 0; i < SIZE; i++)
      this.pixels.data.set(pixels.subarray(4 * SIZE * i, 4 * SIZE * (i + 1)), (SIZE - i - 1) * SIZE * 4)
    this.raw.getContext('2d')!.putImageData(this.pixels, 0, 0)
    this.lastCamera = performance.now()
    return pixels
  }
  update(now: number, force = false) {
    if (!this.world || (!force && now - this.lastRead < 70)) return
    this.lastRead = now
    const w = this.world,
      pose = w.pose,
      arms = w.kind === 'arms'
    const a = arms ? tcp(w, 'left').z : pose.x,
      b = arms ? tcp(w, 'right').z : pose.y
    byId('coord-a').textContent = fmt(a) + ' m'
    byId('coord-b').textContent = fmt(b) + ' m'
    byId('coord-c').textContent = arms ? String(w.d.ncon) : unit(pose.yaw, false)
    byId('time').textContent = fmt(w.time, 2) + ' s'
    if (this.active) {
      this.rows.forEach(({ row, target, actual, id, linear, low, high }, i) => {
        const q = w.d.qpos[id]
        target.textContent = unit(w.ctrl[i], linear)
        actual.textContent = unit(q, linear)
        row.style.setProperty('--fraction', clamp((q - low) / (high - low || 1), 0, 1) * 100 + '%')
      })
    }
    if (arms && now - this.lastCamera > 120) this.capture()
    const ctx = this.map.getContext('2d')!,
      k = this.map.width / 2,
      r = halfSpan[w.kind]
    ctx.drawImage(this.raw, 0, 0, k * 2, k * 2)
    ctx.save()
    ctx.translate(k, k)
    ctx.lineWidth = 4
    ctx.strokeStyle = '#202831'
    for (const t of this.current?.targets ?? []) {
      if (!t) continue
      ctx.beginPath()
      ctx.arc((t.x / r) * k, (-t.y / r) * k, arms ? 26 : 18, 0, Math.PI * 2)
      ctx.stroke()
    }
    if (!arms) {
      ctx.translate(clamp((pose.x / r) * k, 9 - k, k - 9), clamp((-pose.y / r) * k, 9 - k, k - 9))
      ctx.rotate(-pose.yaw)
      ctx.beginPath()
      ctx.moveTo(18, 0)
      ctx.lineTo(-13, 13)
      ctx.lineTo(-7, 0)
      ctx.lineTo(-13, -13)
      ctx.closePath()
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.fillStyle = '#202831'
      ctx.fill()
    }
    ctx.restore()
  }
}
