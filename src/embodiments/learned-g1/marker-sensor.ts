import type { MarkerColor, Predicate, Query } from './language'

/** Top-down virtual paint sensor (not a physical head camera, not general
 * object recognition). Reads actually rasterized marker-layer RGBA pixels
 * bottom-up from WebGL, never the marker mesh positions or scenario labels. */
export const SENSOR_SIZE = 128
export const SENSOR_HALF_SPAN = 2.1
export const MARKER_RADIUS = 0.14
export const MARKER_PALETTE: Record<MarkerColor, number> = {
  red: 0xff3344,
  green: 0x28c970,
  blue: 0x3366ff,
}
const COLORS: MarkerColor[] = ['red', 'green', 'blue']
export type Marker = {
  color: MarkerColor
  forward: number
  left: number
  range: number
  area: number
}
export type SceneReading = { markers: Marker[]; uncertain: MarkerColor[] }
type PixelClass = 0 | 1 | 2 | 3

function classify(r: number, g: number, b: number): PixelClass {
  // Explicit strong-channel margin; tolerate sRGB render encoding/material
  // variation but not weak, grey, white or mixed boundary pixels.
  if (r >= 100 && r > g * 1.4 && r > b * 1.4) return 1
  if (g >= 100 && g > r * 1.4 && g > b * 1.4) return 2
  if (b >= 100 && b > r * 1.4 && b > g * 1.4) return 3
  return 0
}
export function readMarkers(
  rgba: Uint8Array,
  size = SENSOR_SIZE,
  halfSpan = SENSOR_HALF_SPAN,
): SceneReading {
  if (
    !Number.isInteger(size) ||
    size < 16 ||
    size > 256 ||
    rgba.length !== size * size * 4 ||
    !Number.isFinite(halfSpan) ||
    halfSpan <= 0
  )
    throw new Error('Invalid planar marker camera frame.')
  const total = size * size,
    classes = new Uint8Array(total)
  for (let i = 0; i < total; i++) {
    const p = i * 4
    if (rgba[p + 3] >= 128) classes[i] = classify(rgba[p], rgba[p + 1], rgba[p + 2])
  }
  const seen = new Uint8Array(total),
    queue = new Int32Array(total)
  const components: Marker[] = [],
    uncertain = new Set<MarkerColor>()
  const resolution = (2 * halfSpan) / size
  for (let start = 0; start < total; start++) {
    const colorId = classes[start]
    if (!colorId || seen[start]) continue
    const color = COLORS[colorId - 1]
    let head = 0,
      tail = 1,
      sumX = 0,
      sumY = 0,
      edge = false,
      minX = size,
      maxX = 0,
      minY = size,
      maxY = 0
    queue[0] = start
    seen[start] = 1
    while (head < tail) {
      const idx = queue[head++],
        x = idx % size,
        y = Math.floor(idx / size)
      sumX += x + 0.5
      sumY += y + 0.5
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      edge ||= x === 0 || x === size - 1 || y === 0 || y === size - 1
      const add = (neighbor: number) => {
        if (classes[neighbor] === colorId && !seen[neighbor]) {
          seen[neighbor] = 1
          queue[tail++] = neighbor
        }
      }
      if (x > 0) add(idx - 1)
      if (x < size - 1) add(idx + 1)
      if (y > 0) add(idx - size)
      if (y < size - 1) add(idx + size)
    }
    if (tail < 8) {
      // Tiny partial pixels touching the camera boundary can be a clipped
      // marker. Do not treat that as reliable absence in a conditional.
      if (edge) uncertain.add(color)
      continue
    }
    const nominal = Math.PI * (MARKER_RADIUS / resolution) ** 2
    const aspect = (maxX - minX + 1) / (maxY - minY + 1)
    // Any partly clipped, implausibly sized or elongated component is
    // uncertain, not absent and not safe for commanding motion.
    if (edge || tail < nominal * 0.35 || tail > nominal * 1.8 || aspect < 0.6 || aspect > 1.66) {
      uncertain.add(color)
      continue
    }
    const forward = (sumY / tail - size / 2) * resolution
    const left = (size / 2 - sumX / tail) * resolution
    components.push({ color, forward, left, range: Math.hypot(forward, left), area: tail })
  }
  for (const color of COLORS)
    if (components.filter((m) => m.color === color).length > 1) uncertain.add(color)
  return { markers: components.filter((m) => !uncertain.has(m.color)), uncertain: [...uncertain] }
}
export function markerFor(reading: SceneReading, color: MarkerColor): Marker | undefined {
  if (reading.uncertain.includes(color))
    throw new Error('The ' + color + ' marker is ambiguous or clipped; no movement was selected.')
  const options = reading.markers.filter((m) => m.color === color)
  if (options.length > 1)
    throw new Error('There is more than one ' + color + ' marker; no movement was selected.')
  return options[0]
}
function describe(m: Marker) {
  const forward = m.forward >= 0 ? 'ahead' : 'behind',
    left = m.left >= 0 ? 'left' : 'right'
  return (
    m.color +
    ' marker: about ' +
    Math.abs(m.forward).toFixed(2) +
    ' m ' +
    forward +
    ' and ' +
    Math.abs(m.left).toFixed(2) +
    ' m ' +
    left +
    ' (range ' +
    m.range.toFixed(2) +
    ' m).'
  )
}
export function answerQuery(q: Query, reading: SceneReading) {
  if (q.kind === 'visible')
    return reading.markers.length
      ? reading.markers.map(describe).join(' ') +
          (reading.uncertain.length ? ' Uncertain/clipped: ' + reading.uncertain.join(', ') + '.' : '')
      : reading.uncertain.length
        ? 'Only uncertain/clipped marker pixels: ' + reading.uncertain.join(', ') + '.'
        : 'No markers detected in the planar camera.'
  if (q.kind === 'where') {
    const m = markerFor(reading, q.color)
    return m ? describe(m) : 'The ' + q.color + ' marker is not visible in the planar camera.'
  }
  if (reading.uncertain.length)
    throw new Error('A marker is ambiguous or clipped; I cannot reliably identify the closest one.')
  const sorted = [...reading.markers].sort((a, b) => a.range - b.range)
  if (!sorted.length) return 'No markers detected in the planar camera.'
  if (sorted.length > 1 && sorted[1].range - sorted[0].range < 0.12)
    return 'The closest markers are too close in measured range to distinguish reliably.'
  return 'Closest: ' + describe(sorted[0])
}
export function evaluatePredicate(
  p: Predicate,
  reading: SceneReading,
): { yes: boolean; message: string } {
  if (p.kind === 'visible') {
    const m = markerFor(reading, p.color)
    return {
      yes: !!m,
      message: m
        ? 'The ' + p.color + ' marker is detected in the current RGB sensor.'
        : 'The ' + p.color + ' marker is not detected in the current RGB sensor.',
    }
  }
  const a = markerFor(reading, p.first),
    b = markerFor(reading, p.second)
  if (!a || !b)
    throw new Error('Both markers must be visible for a range comparison. No action selected.')
  if (Math.abs(a.range - b.range) < 0.12)
    throw new Error('The measured ranges are too close to distinguish safely. No action selected.')
  return {
    yes: a.range < b.range,
    message:
      p.first +
      ' range ' +
      a.range.toFixed(2) +
      ' m; ' +
      p.second +
      ' range ' +
      b.range.toFixed(2) +
      ' m.',
  }
}
