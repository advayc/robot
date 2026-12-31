import type { Point, Robot } from '../sim/physics'
import { SIZE, cubeColors, halfSpan, palette, type Color, type Crop } from './types'

export type Marker = Point & { color: Color }

function delta(i: number, span: number, origin: number, center: number) {
  return ((i + 0.5) / (SIZE / 2) - 1) * span + origin - center
}

// Clip each axis using the same pixel centers as the hit test. This avoids rounding
// a projected edge differently when a crop puts it exactly on a pixel center.
function extent(span: number, origin: number, center: number, radius: number) {
  const inside = (i: number) => Math.abs(delta(i, span, origin, center)) < radius
  let start = 0,
    end = SIZE
  while (start < end && !inside(start)) start++
  while (end > start && !inside(end - 1)) end--
  return { start, end }
}

/** Bottom-up Learn and test fixture. Later markers cover earlier ones, leaving alpha at 218. */
export function rasterizeMarkers(
  frame: Uint8Array,
  robot: Robot,
  markers: readonly Marker[],
  crop?: Crop,
) {
  frame.fill(218)
  const span = halfSpan[robot] * (crop?.scale ?? 1)
  const cx = crop?.x ?? 0,
    cy = crop?.y ?? 0
  for (const p of markers) {
    const block = robot === 'arms' && cubeColors.includes(p.color)
    const radius = robot !== 'arms' ? 0.09 * halfSpan[robot] : block ? 0.0225 : 0.052
    const cols = extent(span, cx, p.x, radius)
    const rows = extent(span, cy, p.y, radius)
    const rgb = parseInt(palette[p.color].slice(1), 16)
    for (let y = rows.start; y < rows.end; y++) {
      const dy = delta(y, span, cy, p.y)
      for (let x = cols.start; x < cols.end; x++) {
        if (block || Math.hypot(delta(x, span, cx, p.x), dy) < radius) {
          const i = 4 * (y * SIZE + x)
          frame[i] = rgb >> 16
          frame[i + 1] = (rgb >> 8) & 255
          frame[i + 2] = rgb & 255
        }
      }
    }
  }
  return frame
}
