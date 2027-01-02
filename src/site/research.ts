import './shell'
import './research.css'
import phrases from '../../reports/simulator/browser-language.json'
import previous from '../../reports/simulator/baseline-browser-language.json'
import vision from '../../reports/simulator/development.json'
import adaptation from '../../reports/adaptation.json'
import team from '../../training/half_court/team-report.json'
import rebound from '../../training/half_court/rebound-report.json'
import finish from '../../training/half_court/finish-training.json'
import games from '../../training/half_court/games.json'
import footwork from '../../reports/sports/badminton-learning/rally/gait-fit.json'
import racket from '../../reports/sports/badminton-learning/rally/fit.json'
import smash from '../../reports/sports/badminton-learning/rally/smash-fit.json'

import defense from '../../training/half_court/defense-report.json'
import singles from '../../reports/sports/badminton-learning/rally/singles-fit.json'
import matches from '../../reports/sports/table-tennis/matches.json'
import drives from '../../reports/sports/table-tennis/drive.json'
import volleyball from '../arena/volleyball/training.json'
import dodgeball from '../arena/dodgeball/report.json'
import penalties from '../arena/penalties/report.json'

type Series = {
  photo?: string
  finding?: string
  name: string
  note: string
  measurements: number[]
  labels?: string[]
  unit: string
  digits?: number
  maximum?: number
  selected?: number
  countsOnly?: boolean
}

const byRobot = ['Biped', 'Quadruped', 'Spot', 'Twin arms']
function language(name: string, report: typeof phrases, note: string): Series {
  const { biped, quad, spot, arms } = report.exact_by_robot
  const perRobot = report.n / byRobot.length
  return {
    name,
    note,
    labels: byRobot,
    measurements: [biped, quad, spot, arms],
    unit: '/ ' + perRobot,
    digits: 0,
    maximum: perRobot,
  }
}
const runs: Record<string, Series[]> = {
  matches: [
    {
      name: 'Table tennis · Landing error',
      measurements: drives.sessions.map((s) => s.meanErrorM * 1000),
      unit: 'mm',
      selected: drives.sessions.length,
      note: 'Mean distance from the landing target over 2,048 test shots. The model estimates how much lift offsets air drag. Lower is better.',
      photo: 'table-tennis',
      finding: `Across ${matches.trained.completed} best-of-three matches per controller, rallies averaged ${matches.trained.meanHits.toFixed(2)} contacts with the learned aiming correction and ${matches.baseline.meanHits.toFixed(2)} without it. Both runs include spin.`,
    },
    {
      name: 'Basketball · Defense loss',
      measurements: defense.history.map((r) => r.validation.loss),
      unit: '',
      digits: 3,
      selected: defense.selected.round,
      note: 'Each round faces the same 100 opening plays. Points allowed, poor spacing and mistimed contests raise the loss. Lower is better.',
      photo: 'basketball',
      finding: `Across ${games.games} games, the nearest defender was an average of ${games.defense.catches.find((c) => c.type === 'kick-out')!.meanGapM.toFixed(2)} m from the receiver when a kick-out pass arrived.`,
    },
    {
      name: 'Badminton · Court depth',
      measurements: singles.rounds.map((r) => r.winner.depthM),
      unit: 'm',
      selected: singles.selectedRound,
      note: 'Average of the farthest distances each player reached from the net in the winning trial. Each round starts from a different feed.',
      photo: 'badminton',
      finding:
        'In 19 of 32 paired points a player moved more than three metres behind the net. Only five points went that deep before training.',
    },
    {
      name: 'Volleyball · Dig position',
      measurements: volleyball.training.log.map((r) => r.mean.digDepth),
      unit: 'm',
      selected: volleyball.training.rounds,
      note: 'Distance behind the net where backcourt defenders prepare for the spike. Each round tests 12 sets of positions in full games.',
      photo: 'volleyball',
      finding: `In ${volleyball.heldOut.trained.games} held-out games per controller, the trained team positioning led to ${volleyball.heldOut.trained.contactsPerPoint.toFixed(2)} contacts per point, up from ${volleyball.heldOut.baseline.contactsPerPoint.toFixed(2)} with the starting positions.`,
    },
    {
      name: 'Dodgeball · Throwing position',
      measurements: dodgeball.history.map((r) => r.policy.depth),
      unit: 'm',
      selected: dodgeball.sessions,
      note: 'Target distance from the centre line before releasing the ball. Shorter throws give defenders less time to react.',
      photo: 'dodgeball',
      finding: `Overhand throws averaged ${dodgeball.evaluation.selfPlay.motion.overhandMeanMps.toFixed(1)} m/s in self-play. Against a team with the same approach distance, the trained players won ${dodgeball.evaluation.versusPressOnly.trainedWins} of ${dodgeball.evaluation.versusPressOnly.games} matches.`,
    },
    {
      name: 'Penalties · Run-up and strike',
      measurements: penalties.motion.rounds.map((r) => r.loss),
      unit: '',
      selected: penalties.motion.rounds.length,
      note: 'Each round compares 16 ways to take the kick. A lower score means the knee angles and arm swing are closer to the movement targets.',
      photo: 'penalties',
      finding: `The striker takes five steps, plants the left foot and swings through the ball. Launch speed averaged ${penalties.evaluation.meanKmh.toFixed(1)} km/h across ${penalties.evaluation.kicks.toLocaleString('en-US')} kicks.`,
    },
    {
      name: 'Penalties · Placement error',
      measurements: penalties.rounds.map((r) => r.validationRmseM * 1000),
      unit: 'mm',
      selected: penalties.selectedSession,
      digits: 3,
      note: 'Root mean square error at the goal line over 256 targets, without a goalkeeper or frame. Lower is better.',
      photo: 'penalties',
      finding:
        'Shots in a match include aiming variation, posts and a diving goalkeeper. Saved shots can still deflect over the line.',
    },
  ],
  simulator: [
    language(
      'Conversational commands',
      phrases,
      `In the browser, the retrained model matched the action, target order and comparison on ${phrases.correct.exact} of ${phrases.n} new phrases. The earlier model matched ${previous.correct.exact}. Both misread six of 20 unsupported requests. This tests language before motion planning.`,
    ),
    language(
      'Same commands before retraining',
      previous,
      `The previous weights matched ${previous.correct.exact} of ${previous.n} phrases. Each robot had 25 supported and five unsupported requests. Neither model trained on these exact phrases.`,
    ),
    {
      name: 'Policy checks',
      note: 'Each check uses a separate development set. Vision counts objects within one pixel. Steering compares the output with a teacher.',
      labels: ['Skill', 'Target', 'Vision', 'Steering'],
      measurements: [
        vision.phrases.intent_correct / vision.phrases.n,
        vision.phrases.slots_correct / vision.phrases.n,
        vision.objects.within_1px / vision.objects.n,
        vision.steering.teacher_agreement,
      ].map((x) => 100 * x),
      maximum: 100,
      unit: '%',
      digits: 1,
    },
    {
      name: 'Teaching a new routine',
      countsOnly: true,
      note: `The adapted policy recalled ${adaptation.training_recall.recalled} of ${adaptation.training_recall.examples} taught phrases. These are training examples. The original model stays available after import.`,
      labels: ['Recorded runs', 'Camera views', 'Motion frames', 'Updates'],
      measurements: [
        adaptation.training.demonstrations.recordings,
        adaptation.training.demonstrations.camera_observations,
        adaptation.training.demonstrations.frames,
        adaptation.training.demonstrations.steps,
      ],
      digits: 0,
      unit: '',
    },
  ],
  basketball: [
    {
      name: 'Rebound distance error',
      measurements: rebound.rounds.map((r) => r.meanSeparationM * 100),
      unit: 'cm',
      note: `A fixed jump missed by ${(rebound.fixed.meanSeparationM * 100).toFixed(2)} cm on average. Each round used the same 16,384 targets without defenders. Lower is better.`,
      selected: 5,
    },
    {
      name: 'Team movement error',
      measurements: team.rounds.slice(1).map((r) => r.footwork_error_m * 100),
      unit: 'cm',
      note: `Players started ${(team.rounds[0].footwork_error_m * 100).toFixed(2)} cm from their targets on average. Lower is better. The game still assigns routes and defensive roles.`,
      selected: 5,
    },
    ...finish.plays.map((play, i) => ({
      name: play + ' target error',
      measurements: finish.rounds.map((r) => 100 * r.targetRmsM[i]),
      unit: 'cm',
      note: `Root mean square distance to the target in an isolated drill. The training range widened each round. In ${games.games} games with defenders and rim contact, ${games.finishes[i].scored} of ${games.finishes[i].attempts} went in.`,
      selected: 5,
    })),
  ],
  badminton: [
    {
      name: 'Jump smash speed error',
      measurements: smash.validationMAE.map((r) => r.faceMps),
      digits: 3,
      unit: 'm/s',
      selected: smash.selectedRound,
      note: `Mean error in the requested racket speed across ${smash.validation.toLocaleString('en-US')} validation swings. Lower is better.`,
    },
    {
      name: 'Footwork cost',
      measurements: footwork.history.map((r) => r.rankedCost),
      digits: 3,
      unit: '',
      selected: footwork.selectedRound,
      note: 'The cost penalizes slipping, hard landings, effort and tracking errors. Round 1 had the lowest cost on 100 held-out moves, so it stayed in the game.',
    },
    {
      name: 'Racket speed error',
      measurements: racket.validationMAE.map((r) => r.speedMps),
      digits: 4,
      unit: 'm/s',
      selected: racket.selectedRound,
      note: 'Mean error in the requested swing speed across 2,537 held-out impacts. Lower is better.',
    },
  ],
}

// Keep chart labels and exact values in the same row, including on small screens.
function results(container: HTMLElement, series: Series[]) {
  const picker = document.createElement('select')
  picker.setAttribute('aria-label', 'Training measurement')
  series.forEach((s, i) => picker.add(new Option(s.name, String(i))))
  const list = document.createElement('ul')
  const note = document.createElement('p')
  note.setAttribute('aria-live', 'polite')
  const render = () => {
    const s = series[picker.selectedIndex]
    const ceiling = s.maximum ?? Math.max(...s.measurements)
    list.replaceChildren(
      ...s.measurements.map((v, i) => {
        const row = document.createElement('li')
        const name = document.createElement('span')
        name.textContent = s.labels?.[i] ?? 'Round ' + (i + 1)
        const bar = document.createElement('span')
        if (!s.countsOnly) bar.className = 'meter'
        bar.style.setProperty('--length', (100 * v) / ceiling + '%')
        const value = document.createElement('span')
        value.textContent = v.toFixed(s.digits ?? 2) + (s.unit ? ' ' + s.unit : '')
        if (i + 1 === s.selected) {
          row.className = 'selected'
          const label = document.createElement('small')
          label.textContent = 'Used'
          name.append(' ', label)
        }
        row.append(name, bar, value)
        return row
      }),
    )
    note.textContent = s.note
    if (s.photo) {
      document.querySelector<HTMLImageElement>('#match-photo')!.src =
        '/media/site/arena-' + s.photo + '.webp'
      document.getElementById('match-finding')!.textContent = s.finding ?? ''
    }
  }
  container.append(picker, list, note)
  picker.onchange = render
  render()
}
for (const el of document.querySelectorAll<HTMLElement>('[data-run]')) results(el, runs[el.dataset.run!])

const links = document.querySelectorAll<HTMLAnchorElement>('.studies a')
function reveal() {
  const hash = location.hash
  if (hash === '#sports') document.querySelector<HTMLDetailsElement>('#sports')!.open = true
  const study = Array.from(links).find((a) => a.hash === hash)
  if (!study) return
  for (const link of links) {
    document.getElementById(link.hash.slice(1))!.hidden = link !== study
    if (link === study) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
}
for (const link of links)
  link.onclick = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    // Preserve the router's current entry. Replacing it with null schedules a
    // second navigation that can overwrite a newer fragment such as #sports.
    history.replaceState(history.state, '', link.hash)
    reveal()
  }
reveal()
addEventListener('hashchange', reveal)
