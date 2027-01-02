import './soccer.css'
import '../../site/shell'
import { el, showMotion, startCourt } from '../learned-g1/controls'
import { SoccerWorld, verifySoccer, type SoccerMode } from './world'
import { SoccerView } from './view'

void startCourt('/arena/g1-soccer-ground', verifySoccer, SoccerWorld, SoccerView, {
  modeKey: 'soccer',
  initialMode: 'short-pass',
  stepsPerFrame: 25,
  ready: 'Ready · free regulation-size ball',
  running: 'Actual physics · free soccer ball',
  scenarios: (world) => world.plan.cases.length,
  reset(world, lane, mode) {
    world.reset(world.plan.cases[lane], mode as SoccerMode)
  },
  readings(world, mode) {
    const r = world.result
    showMotion(world.time, r, r.finalFeet, r.swings)
    el('distance').textContent = r.ballDisplacement[0].toFixed(3) + ' m'
    el('ball-contact').textContent = String(r.episodes.length) + ' touch episodes'
    el('ball-floor').textContent = String(r.ballGroundTicks) + ' ticks'
    el('other-contact').textContent = r.otherContacts.length ? r.otherContacts.join(', ') : 'none'
    el('command').textContent =
      mode === 'neutral'
        ? 'Neutral stand'
        : mode === 'short-pass'
          ? 'Short pass'
          : 'Close dribble · experimental'
  },
  done(world, mode) {
    if (mode === 'neutral') {
      const r = world.result
      return r.ballFootTicks || r.otherContacts.length
        ? 'Neutral · unexpected actual contact'
        : 'Neutral · no foot contact'
    }
    if (!world.qualified) return 'Incomplete physical skill'
    return mode === 'short-pass' ? 'Short pass · physical recovery' : 'Close dribble · physical recovery'
  },
})
