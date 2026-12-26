import { clamp, distance, type Point } from '../sim/physics'

/** Euclidean distance from a painted marker to a straight centerline segment. */
export function segmentClearance(start: Point, end: Point, marker: Point): number {
  const x = end.x - start.x,
    y = end.y - start.y,
    n = x * x + y * y
  const t = n ? clamp(((marker.x - start.x) * x + (marker.y - start.y) * y) / n, 0, 1) : 0
  return Math.hypot(start.x + t * x - marker.x, start.y + t * y - marker.y)
}

/** Shortest visible polyline around one circular keep-clear region. The sampled
 * ring is enlarged to ensure its chords remain outside the exclusion radius.
 * This operates on the network's projected marker centers, not hidden scene data.
 */
export function detour(
  start: Point,
  goal: Point,
  marker: Point,
  radius: number,
  limit: number,
  buffer = 0,
): Point[] {
  if (!Number.isFinite(radius) || radius <= 0 || limit <= 0 || !Number.isFinite(buffer) || buffer < 0)
    throw new Error('Invalid clearance.')
  if (distance(start, marker) < radius || distance(goal, marker) < radius)
    throw new Error(
      'The robot or destination is inside the keep-clear area. Move the marker farther away.',
    )
  // If a measured gait drifts inside the optional comfort buffer, still
  // permit an outward segment while enforcing the true minimum clearance.
  const threshold = (...ends: Point[]) =>
    Math.max(radius, Math.min(radius + buffer, ...ends.map((p) => distance(p, marker) - 1e-9)))
  if (segmentClearance(start, goal, marker) >= threshold(start, goal)) return [goal]
  const samples = 16,
    ring = (radius + buffer) / Math.cos(Math.PI / samples) + radius * 0.075,
    vertices = [start, goal]
  for (let i = 0; i < samples; i++) {
    const a = (2 * Math.PI * i) / samples,
      p = { x: marker.x + ring * Math.cos(a), y: marker.y + ring * Math.sin(a) }
    if (Math.abs(p.x) <= limit && Math.abs(p.y) <= limit) vertices.push(p)
  }
  const cost = vertices.map(() => Infinity),
    prev = vertices.map(() => -1),
    visited = new Set<number>()
  cost[0] = 0
  for (;;) {
    let u = -1
    for (let i = 0; i < vertices.length; i++)
      if (!visited.has(i) && (u === -1 || cost[i] < cost[u])) u = i
    if (u < 0 || !Number.isFinite(cost[u]))
      throw new Error('No visible detour around the keep-clear marker.')
    if (u === 1) break
    visited.add(u)
    for (let v = 0; v < vertices.length; v++) {
      if (v === u || visited.has(v)) continue
      if (segmentClearance(vertices[u], vertices[v], marker) < threshold(vertices[u], vertices[v]) - 1e-9)
        continue
      const next = cost[u] + distance(vertices[u], vertices[v])
      if (next < cost[v]) {
        cost[v] = next
        prev[v] = u
      }
    }
  }
  const path: Point[] = []
  for (let i = 1; i > 0; i = prev[i]) path.unshift(vertices[i])
  return path
}
