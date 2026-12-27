// The shuttle starts between the guide fingers, then drops under gravity.
// This is a player's court frame, relative to the pelvis slide origins.
export const SERVICE_POINT = [-0.238, -0.505, 0.945]
export const SERVICE_TIME = 0.64
export const DROP_TIME = 0.125

// The racket crosses the body below the right wrist. Seed the inverse
// kinematics from the appropriate elbow angle for each diagonal.
export function servicePose(yaw) {
  const arm =
    yaw < 0
      ? [-1.666, -0.646, 0.389, 1.303, -1.398, -0.465, -0.87]
      : [-0.66, -0.789, 0.316, -0.012, -1.023, 0.349, -0.484]
  return [0.2, 0.045, 0.16, -1.179, 0.995, -0.281, 0.573, -0.08, -0.371, -0.643, ...arm]
}

export function shortServe(q, v, reach, guard, zero) {
  const withdraw = [0.2, 0.045, 0.16, -1.03, 1.12, 0.1, 0.41, -0.055, -0.22, -0.48]
  const hit = q.slice()
  hit.splice(0, 10, ...withdraw)
  const extend = reach(0.065)
  extend.splice(0, 10, 0.18, 0.05, 0.13, -0.62, 0.87, 0.19, 0.26, 0, 0, 0)
  const begin = reach(-0.029)
  return [
    [-SERVICE_TIME, begin, zero],
    [-0.37, begin, zero],
    [-DROP_TIME, reach(-0.057), zero],
    [0, hit, v],
    [0.145, extend, zero],
    [0.56, guard, zero],
  ]
}

export function serviceRates(J, normal, speed, solve) {
  // Weight the seven racket-arm joints before solving. Keep the guide hand
  // and trunk still at contact, then scale to the requested normal speed.
  const weights = [0.55, 0.72, 0.94, 0.78, 1, 0.97, 0.56]
  const jac = J.map((row) => row.slice(10).map((x, i) => x * weights[i]))
  const rates = solve(jac, normal, 0.032).map((x, i) => x * weights[i])
  const component = J.reduce(
    (s, row, i) => s + normal[i] * rates.reduce((a, x, j) => a + x * row[j + 10], 0),
    0,
  )
  return [...Array(10).fill(0), ...rates.map((x) => (x * speed) / component)]
}
// Linear inverse fits from cork strikes on each service diagonal. The inputs
// are the requested exit velocity and the output is yaw, pitch and face speed.
export function serviceAction([x, y, z], policy) {
  const [yaw, pitch, speed] =
    x < 0
      ? [
          0.11837 * x + 0.01672 * y - 0.00474 * z - 0.23369,
          0.03485 * x - 0.06183 * y + 0.10057 * z + 0.49466,
          -0.10275 * x + 0.71891 * y + 0.23894 * z - 0.44968,
        ]
      : [
          0.12408 * x - 0.03309 * y - 0.00423 * z + 0.15562,
          0.00731 * x - 0.05943 * y + 0.09601 * z + 0.47029,
          0.20032 * x + 0.72092 * y + 0.20409 * z - 0.45709,
        ]
  return [yaw + policy.yaw, pitch + policy.pitch, speed + policy.power]
}
