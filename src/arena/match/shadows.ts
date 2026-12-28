import * as T from 'three'
const V = T.Vector3
// Draw the six CAD models only once. The light sees one inexpensive batch
// of ellipsoids fitted to the dimensions and live transform of each link.
export function playerShadows(
  scene: T.Scene,
  parts: Map<string, T.Group>,
  athletes: { group: T.Group; links: Map<string, T.Group> }[],
) {
  const links = Array.from(parts, ([name, part]) => {
    const box = new T.Box3().setFromObject(part)
    const local = new T.Matrix4()
      .scale(box.getSize(new V()).multiplyScalar(0.5))
      .setPosition(box.getCenter(new V()))
    return { name, local }
  })
  const casters = new T.InstancedMesh(
    new T.SphereGeometry(1, 8, 6),
    new T.MeshBasicMaterial(),
    parts.size * athletes.length,
  )
  casters.instanceMatrix.setUsage(T.DynamicDrawUsage)
  casters.castShadow = true
  casters.frustumCulled = false
  casters.layers.set(1)
  scene.add(casters)
  const matrix = new T.Matrix4()
  return () => {
    let i = 0
    for (const athlete of athletes) {
      if (!athlete.group.visible) continue
      athlete.group.updateMatrixWorld()
      for (const { name, local } of links) {
        matrix.multiplyMatrices(athlete.links.get(name)!.matrixWorld, local)
        casters.setMatrixAt(i++, matrix)
      }
    }
    casters.count = i
    casters.instanceMatrix.needsUpdate = true
  }
}
