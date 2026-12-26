import type { World } from '../src/sim/physics'

/** Check for contact between arms using MuJoCo contact pairs, without
 * treating gripper/object or two fingers on the same hand as collisions. */
export function checkSeparation(w: World) {
  if (w.kind !== 'arms') return
  const contacts = w.d.contact
  try {
    for (let j = 0; j < w.d.ncon; j++) {
      const c = contacts.get(j)!
      const a = w.bodies[w.m.geom_bodyid[c.geom1]]
      const b = w.bodies[w.m.geom_bodyid[c.geom2]]
      c.delete()
      if (
        (a.startsWith('left_') && b.startsWith('right_')) ||
        (a.startsWith('right_') && b.startsWith('left_'))
      ) {
        throw new Error('Arm collision at ' + w.time.toFixed(3) + ' s between ' + a + ' and ' + b)
      }
    }
  } finally {
    contacts.delete()
  }
}
