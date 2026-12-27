import * as T from 'three'

// Hanging rows of knots follow the measured ball. This one-way coupling
// can't steer a shot or affect the MuJoCo score.
export class BasketNet {
  private rows = [1, 0.89, 0.78, 0.68, 0.61, 0.57].map((scale) => ({
    scale,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  }))
  readonly mesh: T.LineSegments
  private readonly original: Float32Array
  private readonly positions: T.Float32BufferAttribute

  constructor(
    private radius: number,
    private spacing: number,
  ) {
    const knots: number[] = [],
      edges: number[] = []
    for (const [j, row] of this.rows.entries()) {
      const r = radius * row.scale
      for (let i = 0; i < 14; i++) {
        const a = ((i + j / 2) * Math.PI) / 7
        knots.push(r * Math.cos(a), r * Math.sin(a), -spacing * j)
        if (j > 0) {
          const top = (j - 1) * 14,
            k = top + 14 + i
          edges.push(top + i, k, k, top + ((i + 1) % 14))
        }
      }
    }
    this.original = Float32Array.from(knots)
    this.positions = new T.Float32BufferAttribute(knots, 3)
    const geometry = new T.BufferGeometry().setAttribute('position', this.positions).setIndex(edges)
    this.mesh = new T.LineSegments(geometry, new T.LineBasicMaterial({ color: 0xf4f0e8 }))
  }

  reset() {
    for (const row of this.rows) row.x = row.y = row.vx = row.vy = 0
    this.positions.copyArray(this.original)
    this.positions.needsUpdate = true
  }

  // Integrate on each solver tick, including during slow replay. The top
  // row stays tied to the rim. Each lower row swings back under tension.
  step(x: number, y: number, z: number, ballRadius: number, dt: number) {
    for (let j = 1; j < this.rows.length; j++) {
      const row = this.rows[j],
        upper = this.rows[j - 1]
      const dz = z + j * this.spacing
      const section = Math.sqrt(Math.max(0, ballRadius * ballRadius - dz * dz))
      row.vx += (100 * (upper.x - row.x) - 12 * row.vx) * dt
      row.vy += (100 * (upper.y - row.y) - 12 * row.vy) * dt
      row.x += row.vx * dt
      row.y += row.vy * dt
      const dx = x - row.x,
        dy = y - row.y,
        offset = Math.hypot(dx, dy)
      if (section > 0 && offset + section > this.radius * row.scale && offset > 0) {
        const move = (offset + section - this.radius * row.scale) / offset
        row.x += dx * move
        row.y += dy * move
      }
      for (let i = 14 * j; i < 14 * (j + 1); i++) {
        this.positions.setXY(i, this.original[3 * i] + row.x, this.original[3 * i + 1] + row.y)
      }
    }
    this.positions.needsUpdate = true
  }
}
