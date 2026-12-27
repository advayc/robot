// Racket contact also produces a vertical constraint force. Check the
// lowest point of both shoes to tell whether the player is off the floor.
export function soleClearance(engine, model, player) {
  const geom = (name) => engine.mj_name2id(model, engine.mjtObj.mjOBJ_GEOM.value, name)
  const floor = geom('floor')
  const soles = ['left', 'right'].flatMap((side) =>
    Array.from({ length: 7 }, (_, i) => geom(side + '_foot' + (i + 1) + '_collision' + player)),
  )
  if (floor < 0 || soles.includes(-1)) throw Error('Missing court or sole geometry')
  const size = model.geom_size
  return (data) => {
    const pos = data.geom_xpos
    const rot = data.geom_xmat
    let bottom = Infinity
    for (const g of soles) {
      const halfHeight = size[3 * g] + Math.abs(rot[9 * g + 8]) * size[3 * g + 1]
      bottom = Math.min(bottom, pos[3 * g + 2] - halfHeight)
    }
    return bottom - pos[3 * floor + 2]
  }
}
