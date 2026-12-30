"""A right-handed G1 swing with pitch-height adjustment and balance feedback.

The robot starts in its settled batting stance. A rigid right wrist mount
and two compliant left-hand constraints hold the bat. The controller only
changes the 29 servo targets. It has no access to the ball after launch.
"""

import numpy as np

# Five rows of signed coefficients, one per movement phase. The compact
# controller recovers each signed coefficient by subtracting its encoded byte from 80.
#
# The five groups on each row follow the G1 actuator order.
#   Left and right legs each use hip pitch, roll, yaw, knee, ankle pitch, roll.
#   The waist uses yaw, roll, pitch.
#   Each arm uses shoulder pitch, roll, yaw, elbow, wrist roll, pitch, yaw.
SWING_COEFFICIENTS = np.array([
    [  # Load the rear leg and coil the torso.
        -22,   0,  -5,  45, -24,   1,
        -20,  -3,   8,  40, -20,   3,
         -6,  -1,   1,
        -10,   3,  -7,   2,  -1,   4,  -4,
          4,  16,   1,   3,  -8,  -9,   4,
    ],
    [  # Start driving with the legs and turning the waist.
          6,   2,   4, -11,   6,  -1,
          3,   3,   1,  -9,   6,  -1,
         24,  -1,   0,
        -16, -36, -14,  29,  -4,  35,  -1,
         17,   3, -13,  20,  32,   8,   3,
    ],
    [  # Accelerate the barrel into the hitting zone.
          6,   0,   3, -16,  10,   1,
          5,   1,  -2, -17,  11,  -1,
         28,   6,  -5,
         33,  22,  29,  21, -41,   4,   1,
        -11, -13,   6,  13,  -3,  22,  -4,
    ],
    [  # Extend through contact.
         18,  11,   9, -19,   4,  -7,
          6,  11,   4,  -6,  -2,  -6,
         11,   4,   2,
         41, -15,  13, -45,  -2, -34,  -8,
        -11,   3,  -1,  15,  11,  14,   2,
    ],
    [  # Bring the bat up and across the body.
         -1,  -5,  -4,  -2,   2,   2,
          3,  -4,  -4,  -5,   3,   2,
         -1,  -2,  -3,
         -9,   3,  -3, -11,  33, -21,  10,
        -46,  -7,  30,   0, -24,  11,  -6,
    ],
], dtype=np.int64)

# The legs use finer angular increments than the waist and arms.
UNITS_PER_RADIAN = np.array([103] * 12 + [40] * 17)


def f(t, a, x, y, z, v, w, h, b):
    """Update a fresh copy of the 29 standing targets in place.

    t is elapsed time in seconds. a holds joint angles in radians.
    (x, y, z) is the launch position in metres. The launch velocity is
    (-v, w, h) in m/s. b is the current pelvis velocity along world Y.
    """
    targets = a
    closing_speed, lateral_speed, upward_speed = v, w, h
    pelvis_y_speed = b

    # Predict arrival at x = 0.15 m. With linear drag of 0.08 per second,
    # distance / launch speed equals (1 - exp(-0.08 * time)) / 0.08.
    travel = (x - 0.15) / closing_speed
    arrival = -12.5 * np.log1p(-0.08 * travel)
    swing_time = t + (0.032 - arrival)

    def ramp(rate, bias):
        return 1 / (1 + 2 ** (-rate * swing_time - bias))

    # These phases overlap. Subtracting a common ramp brings all five
    # contributions back to zero as the robot returns to its stance.
    recovery = ramp(11.5, -8)
    weights = np.array([
        ramp(29, 11.8),
        ramp(24, 3.6),
        ramp(30, 1.2),
        ramp(31, -2),
        ramp(18, -2.9),
    ]) - recovery
    targets += (weights @ SWING_COEFFICIENTS) / UNITS_PER_RADIAN

    # Adjust waist pitch and both shoulder pitches for a high or low ball.
    # Gravity contributes 9.81 / 0.08 = 122.625. Preserve the subtraction
    # order so this yields the same floating-point targets as the short code.
    lateral_position = y + lateral_speed * travel
    height_error = (
        0.878 + 0.064 * lateral_position
        - z - upward_speed * travel
        + 122.625 * (arrival - travel)
    )
    adjustment_window = ramp(27, 6) - ramp(32, -4)
    targets[[14, 15, 22]] += 0.88 * height_error * adjustment_window

    # Dampen residual sway with ankle pitch feedback after the swing.
    targets[4:12:6] -= 0.25 * pelvis_y_speed * ramp(35, -11)
