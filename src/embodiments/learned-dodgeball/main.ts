import '../../site/shell'
import { el, showMotion, startCourt } from '../learned-g1/controls'
import { FoamDefenseWorld, verifyFoamDefense } from './world'
import { FoamDefenseView } from './view'

void startCourt(
  '/arena/g1-foam-dodgeball-defense',
  verifyFoamDefense,
  FoamDefenseWorld,
  FoamDefenseView,
  {
    modeKey: 'defense',
    initialMode: 'sidestep',
    stepsPerFrame: 10,
    ready: 'Ready · fixed rolling lane',
    running: 'Actual physics · free foam ball',
    scenarios: (world) => world.plan.scenarios.length,
    reset(world, lane, mode) {
      world.reset(world.plan.scenarios[lane], mode === 'sidestep')
      // Report the actual initial solver coordinates for the selected lane.
      const launch = world.launchState
      const canvas = el<HTMLCanvasElement>('canvas')
      canvas.dataset.launchLane = String(lane)
      canvas.dataset.launchMode = mode
      canvas.dataset.launchPosition = JSON.stringify(launch.position)
      canvas.dataset.launchVelocity = JSON.stringify(launch.velocity)
      el('launch').textContent = `Lane ${lane + 1} · ${Math.abs(launch.velocity[0]).toFixed(2)} m/s roll`
    },
    readings(world, mode) {
      const r = world.result
      showMotion(world.time, r, r.finalFootContacts, r.supportedSwingCounts)
      el('distance').textContent = r.rootDisplacement[1].toFixed(2) + ' m'
      el('ball-contact').textContent = String(r.ballRobotContactTicks) + ' ticks'
      el('ball-floor').textContent = String(r.ballFloorContactTicks) + ' ticks'
      el('command').textContent = mode === 'sidestep' ? 'Voluntary sidestep' : 'Neutral stand'
    },
    done(world, mode) {
      if (mode === 'sidestep')
        return world.qualified ? 'Lane clear · supported recovery' : 'Incomplete defensive trial'
      return world.result.ballRobotContactTicks
        ? 'Neutral · physical contact'
        : 'Neutral · ball passed naturally'
    },
  },
)
