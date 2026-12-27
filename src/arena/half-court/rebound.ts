import { Vector3 as V } from 'three'
import { type Ball, dt, gravity, playerMass } from './dynamics'
import model from './rebound.json'

export const plantTicks = model.plantTicks
export const reachHeight = 2.19

// Forecast from the last observed velocity. A rim, player or glass impact
// invalidates this solution, so only commit to a jump close to takeoff.
export function descent(ball: Ball, height: number) {
  const vz = ball.velocity.z
  const d = vz * vz + 2 * gravity * (ball.pos.z - height)
  if (d < 0) return
  const time = (vz + Math.sqrt(d)) / gravity
  if (time < 0) return
  const at = ball.pos.clone().addScaledVector(ball.velocity, time).setZ(height)
  return { time, at }
}

export function groundForces(delta: V, velocity: V, seconds: number, rise: number) {
  let x = [delta.x, delta.y, velocity.x, velocity.y, seconds, rise].map(
    (v, i) => (v - model.center[i]) / model.scale[i],
  )
  for (const layer of model.layers) {
    x = layer.weight.map((row, j) => {
      const z = row.reduce((s, w, k) => s + w * x[k], layer.bias[j])
      return layer.bias.length === 3 ? z : Math.tanh(z)
    })
  }
  const a = new V(x[0], x[1], 0).multiplyScalar(17).clampLength(0, 17)
  const normal = Math.min(4300, Math.max(1900, 3100 + x[2] * 1200))
  return { a, normal }
}

export type Jump = ReturnType<typeof planRebound>

// A contested rebound has to be reachable without changing course in flight.
// A miss stays live even when nobody can get to it on the first bounce.
export function planRebound(point: V, pos: V, velocity: V, seconds: number) {
  const to = point.clone().sub(pos).setZ(0)
  const offset = to.clone().clampLength(0, 0.24)
  const delta = to.sub(offset)
  const { a, normal } = groundForces(delta, velocity, seconds, point.z - reachHeight)
  const stance = plantTicks * dt
  const coast = seconds - stance
  const gap = velocity
    .clone()
    .multiplyScalar(seconds)
    .addScaledVector(a, stance * (coast + (stance + dt) / 2))
    .sub(delta)
  if (gap.length() > 0.22 || velocity.clone().addScaledVector(a, stance).length() > 3.6) return
  const speed = (normal / playerMass - gravity) * stance
  if (Math.abs(speed * coast - (gravity * coast * coast) / 2 - (point.z - reachHeight)) > 0.1) return
  return { a, normal, ticks: 0, point }
}
