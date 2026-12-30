// A fixed grip means the G1 rolls its forearm to turn the strings. Project
// the joint rates onto the measured string-normal speed requested by the fit.
export function strikeRates(jacobian, axis, speed) {
  const normal = jacobian[0].map((_, j) => jacobian.reduce((r, row, i) => r + row[j] * axis[i], 0))
  const rate = [
    4.5, -0.29, 1.44, 1.82, 0.18, 0.23, 1.38, -0.16, 0, 0, 4.51, 2.28, 1.33, 8.43, 6.45, 2.82, 0.14,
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
    [-0.705, guard, zero],
    [
      // Start the guide hand first. Leave the racket low during the approach.
      -0.4955,
      [
        -0.255, 0.001, 0.025, -1.326, 0.294, 0.088, 0.622, 0.18, 0.035, 0.015, -0.799, -0.592, -0.535,
        0.22, 0.208, 0.422, -0.051,
      ],
      [
        -2.089, 0.167, -0.71, -5.84, 0.02, 0.29, 2.728, 0.573, 0.036, -0.107, -1.725, -1.786, -0.882,
        -1.432, -3.472, 2.093, -1.819,
      ],
    ],
    [
      // Reach up while loading the racket shoulder with a bent elbow.
      -0.286,
      [
        -0.58, 0.035, -0.095, -1.99, 0.29, 0.14, 0.86, 0.26, 0.04, 0, -1.6, -0.93, -0.65, 0.02, -0.34,
        0.815, -0.32,
      ],
      [-0.38, 0.12, -0.24, -1.7, -0.08, 0.13, -0.03, 0, 0, 0, -4.7, -1.02, 0.09, 0, -0.72, 1.15, -0.17],
    ],
    [
      // Fold the guide arm as the elbow rises. Keep the strings behind it
      // until the final burst of elbow extension and forearm rotation.
      -0.145,
      [
        -0.42, 0.015, -0.17, -0.92, 0.39, 0.18, 0.43, 0.22, 0.03, 0, -2.59, -0.975, -0.54, 0.48, -0.39,
        0.91, -0.37,
      ],
      [2.84, -0.55, 0.2, 10, 0.17, 0.06, -1.85, -0.56, -0.1, 0, -3.44, 0.96, 1.62, 5.44, 1.7, 2.35, -0.4],
    ],
    [0, q, rate],
    [
      0.22,
      [
        0.59, 0.042, 0.26, 0.27, 0.48, 0.25, 0.68, 0.12, 0, 0, -1.66, -0.08, 0.09, 1.73, 0.74, 1.19,
        -0.32,
      ],
      [0.5, 0.01, 0.3, 0.12, 0.02, 0.05, 0.11, 0, 0, 0, 3.25, 0.91, 1.41, -0.85, 0.53, -1.8, 0.79],
    ],
    [0.67, guard, zero],
  ]
  return keys
}
