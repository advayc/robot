// A fixed grip means the G1 rolls its forearm to turn the strings. Project
// the joint rates onto the measured string-normal speed requested by the fit.
export function strikeRates(jacobian, axis, speed) {
  const normal = jacobian[0].map((_, j) => jacobian.reduce((r, row, i) => r + row[j] * axis[i], 0))
  const rate = [
    3.7, -0.21, 1.03, 1.73, 0.26, 0.04, 0.86, -0.16, 0, 0, 4.22, 2.03, 0.8, 6.38, 5.18, 2.46, 0.14,
  ]
  const weight = [0.35, 0.25, 0.15, 0.49, 0.19, 0.28, 0.05]
  const remaining = normal.reduce((r, v, j) => r - v * rate[j], speed)
  const denom = weight.reduce((r, v, j) => r + v * normal[j + 10] ** 2, 0)
  for (let i = 0; i < weight.length; ++i) rate[i + 10] += (remaining * weight[i] * normal[i + 10]) / denom
  return rate
}

// Time in seconds from interception, target joint angles and angular rates.
// Each pose groups the waist, guide arm and racket arm (3 + 7 + 7).
// Keep the elbow moving as the forearm lays back, then finish across the body.
export function overheadSwing(guard, q, rate, zero) {
  const keys = [
    [-0.68, guard, zero],
    [
      -0.24,
      [
        -0.492, 0.02, -0.098, -1.43, 0.3, 0.08, 0.84, 0.15, 0, 0, -2.29, -1.03, -0.67, 0.18, -0.38, 0.84,
        -0.34,
      ],
      [0.11, 0.043, -0.15, 1.4, 0.19, 0.12, -0.27, 0, 0, 0, -3.64, 0.32, 0.02, 0.5, 0, 0.4, -0.1],
    ],
    [0, q, rate],
    [
      0.22,
      [0.55, 0.03, 0.24, 0.41, 0.43, 0.16, 0.8, 0.12, 0, 0, -1.68, -0.1, 0.065, 1.71, 0.73, 1.22, -0.33],
      [0.5, 0.01, 0.3, 0.12, 0.02, 0.05, 0.11, 0, 0, 0, 3.25, 0.91, 1.41, -0.85, 0.53, -1.8, 0.79],
    ],
    [0.67, guard, zero],
  ]
  return keys
}
