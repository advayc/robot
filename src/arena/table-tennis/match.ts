import { dt, random } from './flight'
import { Rally, type Feed, type ReturnAim } from './rally'
import { Score, type Player } from './score'

export type Format = 'rally' | 1 | 3 | 5
export class Match {
  readonly score: Score
  rally: Rally
  last?: Feed
  private nextAim?: ReturnAim
  private random: () => number
  private rest = 0
  private onePoint: boolean
  private pointWinner: Player | null = null
  changedEnds = false

  constructor(
    format: Format,
    seed: number,
    private model?: number[],
  ) {
    this.random = random(seed)
    this.onePoint = format === 'rally'
    this.score = new Score(this.random() < 0.5 ? 0 : 1, format === 'rally' ? 1 : format)
    this.rally = this.serve()
  }

  private serve() {
    const { server, left, expedited } = this.score
    const aim = this.nextAim
    this.nextAim = undefined
    return new Rally(
      { server, left, expedited, aim, seed: Math.floor(this.random() * 2 ** 32) },
      this.model,
    )
  }

  aimReturns(aim: ReturnAim) {
    // The saved feed must reproduce every stroke on replay. Never change it
    // halfway through a point, even when the viewer has paused.
    if (this.rally.time === 0) this.rally.feed.aim = aim
    else this.nextAim = aim
  }

  get winner() {
    return this.onePoint ? this.pointWinner : this.score.winner
  }

  step() {
    if (this.winner !== null) return
    if (this.rest > 0) {
      if (--this.rest === 0) {
        this.rally = this.serve()
        this.changedEnds = false
      } else this.rally.recover()
      return
    }
    const { rally, score } = this
    if (score.tick(dt)) rally.ref.result = { winner: null, call: 'Expedite' }
    else rally.step()
    if (!rally.ref.result) return
    const { winner } = rally.ref.result
    const left = score.left
    score.award(winner)
    this.changedEnds = score.left !== left
    this.pointWinner = winner
    // An interrupted point has no result to replay or score.
    if (winner !== null) this.last = rally.feed
    this.rest = Math.round((this.changedEnds ? 2 : 1.2) / dt)
  }
}
