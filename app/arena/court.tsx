import type { ReactNode } from 'react'
import SimulatorHeader from '../simulator-header'
import SportPicker from './sport-picker'
import { sports, type Sport } from '../../src/arena/instructions'

export default function Court({ sport, children }: { sport: Sport; children: ReactNode }) {
  const {
    name,
    url,
    examples: [first, ...examples],
  } = sports[sport]
  return (
    <>
      <SimulatorHeader unitree />
      <main
        id="main"
        data-sport={sport}
        className={'arena-main humanoid-arena showcase unitree ' + sport + '-page'}
      >
        <div className="court-content">{children}</div>
        <aside aria-label="Unitree G1 controls" className="coach">
          <div className="sport-picker">
            <h1>
              Unitree G1<span className="visually-hidden"> · {name}</span>
            </h1>
            <SportPicker url={url}>
              {Object.values(sports).map(({ name: label, url: path }) => (
                <option key={path} value={path}>
                  {label}
                </option>
              ))}
            </SportPicker>
          </div>
          {/* This link also works if the sport's script never arrives. */}
          <p className="court-wait" role="status">
            Still loading?{' '}
            <a className="button" href={url}>
              Reload sport
            </a>
          </p>
          <p
            id={sport === 'side-on-badminton' ? 'bd-error' : 'gym-error'}
            role="alert"
            data-load-error
            hidden
          />
          <section className="coaching">
            <h2>
              <label htmlFor="prompt">Instruction</label>
            </h2>
            <form id="command-form" className="prompt">
              <textarea
                id="prompt"
                rows={2}
                maxLength={160}
                autoComplete="off"
                enterKeyHint="go"
                placeholder={'Tell the G1 what to do in ' + name.toLowerCase()}
                defaultValue={first}
              />
              <div className="prompt-bar">
                <button
                  type="button"
                  id="speak"
                  hidden
                  disabled
                  aria-pressed="false"
                  aria-label="Speak a command"
                  aria-describedby="voice-info"
                >
                  <i data-icon="mic" />
                </button>
                <button type="button" id="clear">
                  Clear
                </button>
                <button id="run" type="submit" className="button primary" disabled>
                  <i data-icon="play" />
                  Run
                </button>
              </div>
            </form>
            <span id="voice-info" className="visually-hidden">
              Runs the command when you finish speaking. Your browser may process speech online.
            </span>
            <p id="speech-status" role="status" hidden />
            <p id="answer" role="status" hidden />
            <p id="problem" role="alert" hidden />
          </section>
          <section className="coach-examples">
            <h2>Try a command</h2>
            {examples.map((text) => (
              <button key={text} type="button" disabled>
                {text}
                <i data-icon="arrowRight" />
              </button>
            ))}
            <p>Call a play or say “pause”, “resume” or “replay”.</p>
          </section>
        </aside>
      </main>
    </>
  )
}
