import type { Metadata } from 'next'
import Script from 'next/script'
import { sports } from '../../src/arena/instructions'
import Court from './court'

const descriptions = {
  volleyball: [
    '3v3 volleyball',
    'First to 15, win by two. Watch the receiver dig, a teammate set and the hitter attack over the block.',
  ],
  penalties: [
    'Penalty shootout',
    'Each team gets five kicks. The shootout ends early if the trailing side cannot catch up. Ties go to sudden death.',
  ],
  dodgeball: [
    '3v3 dodgeball',
    'First to three rounds. Dodge incoming throws or catch the ball to eliminate the thrower.',
  ],
  baseball: [
    'Baseball practice',
    'Blue pitches and Coral bats. Coral scores one point for a fair hit. Blue scores one for a miss or a foul. First to three wins. Practice covers pitching and hitting only, with no running or fielding.',
  ],
}
type Game = keyof typeof descriptions
export function matchMetadata(sport: Game): Metadata {
  const [name, description] = descriptions[sport]
  return { title: 'Robot · ' + name, description, alternates: { canonical: sports[sport][1] } }
}

export default function MatchPage({ sport }: { sport: Game }) {
  const [name, rules] = descriptions[sport]
  return (
    <>
      <link rel="stylesheet" href="/runtime/match.css" precedence="high" />
      <Court sport={sport}>
        <section className="gym-stage" id="match" aria-label={name}>
          <div className="gym-view">
            <canvas id="court" tabIndex={0} aria-label={name + '. Drag to orbit or scroll to zoom.'} />
            <div className="gym-overlay">
              <div className="gym-player">
                <span role="status" id="match-state" data-state="loading">
                  Loading players…
                </span>
              </div>
              <div className="teams" aria-label="Scoreboard">
                <span>
                  Blue <strong id="blue-score">0</strong>
                </span>
                <span>
                  Coral <strong id="coral-score">0</strong>
                </span>
              </div>
            </div>
            <div className="gym-bottom">
              <span id="play-readout" className="gym-readings">
                {name}
              </span>
              <div data-match-camera="" />
            </div>
          </div>
          <div className="gym-toolbar">
            <div className="gym-actions">
              <button id="play" type="button" className="button primary" disabled>
                Play
              </button>
              <button id="new-game" type="button" className="button" disabled>
                New game
              </button>
            </div>
            <div className="gym-options">
              <button id="replay" type="button" className="button slow-replay" disabled>
                ½× replay
              </button>
              <label>
                <input type="checkbox" id="slow" />½ speed
              </label>
              <label>
                <input type="checkbox" id="trace" />
                Ball trail
              </label>
            </div>
          </div>
          {sport === 'baseball' && (
            <div className="pitch-controls" role="group" aria-label="Next pitch">
              <label>
                Pitch type
                <select id="pitch-type" aria-describedby="pitch-help">
                  <option value="auto">Auto mix</option>
                  <option value="fastball">Fastball</option>
                  <option value="changeup">Changeup</option>
                </select>
              </label>
              <label>
                Swing timing
                <select id="swing-timing" aria-describedby="pitch-help">
                  <option value="auto">Auto</option>
                  <option value="early">Early</option>
                  <option value="on-time">On time</option>
                  <option value="late">Late</option>
                  <option value="take">Take</option>
                </select>
              </label>
              <p id="pitch-help">Blue pitches. Coral bats. Changes apply to the next pitch.</p>
            </div>
          )}
          {sport === 'penalties' && (
            <div id="attempts" role="group" aria-label="Last five kicks per side" />
          )}
          <p role="alert" id="gym-error" hidden />
        </section>
        <details className="practice-notes">
          <summary>How to watch {name.toLowerCase()}</summary>
          <p>{rules}</p>
          <p>
            Press Space to play or pause. Drag to orbit and pinch or scroll to zoom. Follow tracks the
            ball. Replay shows the last six seconds at half speed and keeps the live game paused.
          </p>
          <p>
            The ball and player controllers run locally. Joint poses use inverse kinematics with assisted
            balance and simplified contact.
          </p>
        </details>
      </Court>
      <Script src="/runtime/match.js" strategy="afterInteractive" type="module" />
    </>
  )
}
