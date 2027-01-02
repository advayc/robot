import { Vector3 } from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

/** Keep an on-demand view awake until both the drag and its inertia have ended. */
export function dampedOrbit(controls: OrbitControls, wake: () => void) {
  const eye = new Vector3()
  let settling = false
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  controls.addEventListener('start', () => {
    settling = false
  })
  controls.addEventListener('end', () => {
    settling = true
    wake()
  })
  return (before = eye.copy(controls.object.position)) => {
    const azimuth = controls.getAzimuthalAngle()
    const changed = controls.update()
    // Subthreshold steps accumulate. Near the pole the camera can also turn
    // in place with very little movement of its eye.
    if (
      before.distanceToSquared(controls.object.position) > 1e-12 ||
      Math.abs(controls.getAzimuthalAngle() - azimuth) > 1e-6
    )
      return true
    if (settling) {
      // Flush residual pan or rotation once. Otherwise the next drag has to
      // fight any remaining inertia from overshooting the camera limit.
      settling = false
      controls.enableDamping = false
      controls.update()
      controls.enableDamping = true
    }
    return changed
  }
}
