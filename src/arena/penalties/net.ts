import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments } from 'three'
import type { Point } from '../match/contract'
import { halfWidth, height, netDepth, radius, tube } from './physics'

const width = halfWidth + tube
const top = height + tube

// Each knot is shared by the two strands passing through it. Build the
// back, sides and roof in the same frame as the contact planes.
export function goalNet() {
  const positions: number[] = [],
    edges: number[] = []
  function panel(w: number, h: number, knot: (u: number, v: number) => void) {
    const cols = Math.ceil(w / 0.13),
      rows = Math.ceil(h / 0.13)
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const k = positions.length / 3
        knot(i / cols, j / rows)
        if (i) edges.push(k - 1, k)
        if (j) edges.push(k - cols - 1, k)
      }
  }
  panel(width * 2, top, (u, v) => positions.push(netDepth, width * (2 * u - 1), v * top))
  for (const sign of [-1, 1])
    panel(netDepth, top, (u, v) => positions.push(netDepth * u, sign * width, v * top))
  panel(width * 2, netDepth, (u, v) => positions.push(netDepth * v, width * (2 * u - 1), top))

  const knots = new Float32BufferAttribute(positions, 3)
  const grid = new BufferGeometry().setAttribute('position', knots).setIndex(edges)
  const mesh = new LineSegments(
    grid,
    new LineBasicMaterial({ color: 0xeaf2f5, transparent: true, opacity: 0.48, depthWrite: false }),
  )
  // The flexible back can leave the bounding sphere of the empty goal.
  mesh.frustumCulled = false
  let loaded = false
  function update(ball: Point, netted: boolean) {
    const x = Math.max(0, ball.x + radius - netDepth)
    const y = Math.sign(ball.y) * Math.max(0, Math.abs(ball.y) + radius - width)
    const z = Math.max(0, ball.z + radius - top)
    if (!netted || !(x || y || z)) {
      if (loaded) {
        knots.array.set(positions)
        knots.needsUpdate = true
        loaded = false
      }
      return
    }
    // Reconstruct the pocket from the interpolated ball rather than
    // integrating a second cloth clock. Replays and pauses match exactly.
    const cx = ball.x - x,
      cy = ball.y - y,
      cz = ball.z - z
    for (let k = 0; k < knots.count; k++) {
      const px = positions[3 * k],
        py = positions[3 * k + 1],
        pz = positions[3 * k + 2]
      const d2 = (px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2
      const weight = Math.min(1, px / 0.25) * Math.exp(-d2 / 0.49)
      knots.setXYZ(k, px + weight * x, py + weight * y, pz + weight * z)
    }
    loaded = true
    knots.needsUpdate = true
  }
  return { mesh, update }
}
