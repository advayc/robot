// ITTF Laws 2.9–2.15. Keep identity separate from the end occupied by a player.
export type Player = 0 | 1
export const opponent = (p: Player): Player => (p === 0 ? 1 : 0)
export const names = ['Blue', 'Coral']
export type Result = {
  winner: Player | null
  call: 'Let' | 'Fault' | 'Out' | 'Net' | 'Double bounce' | 'No return' | 'Expedite' | 'Obstruction'
}

export class Score {
  points = [0, 0]
  games = [0, 0]
  history: number[][] = []
  winner: Player | null = null
  left: Player = 0
  private changed = false
  private elapsed = 0
  private oneServe = false
  expedited = false

  constructor(
    public server: Player,
    readonly bestOf: 1 | 3 | 5 = 3,
  ) {
    this.opener = server
  }

  // Time in play. If interrupted mid-point both the score and the server stand.
  tick(dt: number) {
    this.elapsed += dt
    if (this.expedited || this.elapsed < 600 || this.points[0] + this.points[1] >= 18) return false
    this.expedited = true
    return true
  }

  award(p: Player | null) {
    if (p === null || this.winner !== null) return
    const n = ++this.points[p]
    const other = this.points[opponent(p)]
    if (n >= 11 && n - other >= 2) {
      this.history.push(this.points)
      if (++this.games[p] * 2 > this.bestOf) {
        this.winner = p
        return
      }
      // Starting server alternates by game regardless of who won it.
      this.points = [0, 0]
      this.server = opponent(this.opener)
      this.opener = this.server
      this.left = opponent(this.left)
      this.elapsed = 0
      this.oneServe = false
      return
    }
    if (this.history.length === this.bestOf - 1 && n === 5 && !this.changed) {
      this.left = opponent(this.left)
      this.changed = true
    }
    if (this.expedited || (n >= 10 && other >= 10) || this.oneServe) {
      this.server = opponent(this.server)
      this.oneServe = false
    } else this.oneServe = true
  }

  private opener: Player
  get situation() {
    const [a, b] = this.points
    if (this.winner !== null) return this.bestOf === 1 ? 'Game' : 'Match'
    if (this.expedited) return 'Expedite'
    if (Math.max(a, b) < 10) return 'Game ' + (this.history.length + 1)
    if (a === b) return 'Deuce'
    return this.bestOf > 1 && this.games[a > b ? 0 : 1] === Math.floor(this.bestOf / 2)
      ? 'Match point'
      : 'Game point'
  }
}

// One event stream for services, returns, tape clips and misses. Only a legal
// service touching the net is a let. Subsequent net clips stay in play.
export class Umpire {
  hits = 0
  bounces = 0
  net = false
  returns = 0
  hitter: Player
  result?: Result
  constructor(
    readonly server: Player,
    readonly expedited = false,
  ) {
    this.hitter = server
  }

  get legal() {
    return this.bounces === (this.hits === 1 ? 2 : 1)
  }
  get next() {
    return opponent(this.hitter)
  }

  strike(p: Player, legalToss = true) {
    if (this.result) return
    if (this.hits === 0) {
      if (p !== this.server || !legalToss) return this.fault()
    } else if (p !== this.next || !this.legal) {
      this.result = { winner: opponent(p), call: 'Obstruction' }
      return
    }
    this.hitter = p
    this.hits++
    this.bounces = 0
    this.net = false
  }

  bounce(side: Player) {
    if (this.result) return
    if (!this.hits) return this.fault()
    if (this.legal) {
      this.result = { winner: this.hitter, call: 'Double bounce' }
      return
    }
    const serving = this.hits === 1
    const expected = serving && !this.bounces ? this.hitter : this.next
    if (side !== expected) {
      this.result = { winner: this.next, call: serving ? 'Fault' : this.net ? 'Net' : 'Out' }
      return
    }
    this.bounces++
    if (serving && this.net && this.legal) this.result = { winner: null, call: 'Let' }
    if (!serving && this.hitter !== this.server && ++this.returns === 13 && this.expedited)
      this.result = { winner: this.hitter, call: 'Expedite' }
  }

  fault() {
    this.result ??= { winner: this.next, call: 'Fault' }
  }
  out() {
    if (this.result) return
    if (this.legal) this.result = { winner: this.hitter, call: 'No return' }
    else if (this.hits < 2) this.fault()
    else this.result = { winner: this.next, call: this.net ? 'Net' : 'Out' }
  }
}
