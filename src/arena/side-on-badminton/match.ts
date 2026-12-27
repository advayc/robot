export type Player = 0 | 1
export type Service = { server: Player; serviceRight: boolean }

export const names = ['Blue', 'Orange'] as const

// Singles rally scoring. The quick game is a straight race to five.
export class SinglesGame {
  readonly points: [number, number] = [0, 0]
  private server: Player = 0
  winner: Player | null = null

  constructor(readonly target: 5 | 21) {}

  get service(): Service {
    return { server: this.server, serviceRight: this.points[this.server] % 2 === 0 }
  }

  award(player: number | null) {
    // A simulation timeout has no winner. Repeat service on a fresh feed.
    if (this.winner !== null || (player !== 0 && player !== 1)) return
    this.server = player
    const score = ++this.points[player]
    if (
      score >= this.target &&
      (this.target === 5 || score === 30 || score - this.points[1 - player] >= 2)
    )
      this.winner = player
  }

  get situation() {
    const [blue, orange] = this.points
    if (this.winner !== null || Math.max(blue, orange) < this.target - 1) return `Game to ${this.target}`
    if (blue === orange) return blue === 29 || this.target === 5 ? 'Deciding point' : 'Deuce'
    return `Game point · ${names[blue > orange ? 0 : 1]}`
  }
}
