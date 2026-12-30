"""Badminton return for the stock free-base G1 sports drill.

This is an expanded version of the compact policy. The phase curves, weights,
units and floating-point evaluation order are the same. The caller supplies a
fresh copy of the 29-axis ready posture before every control tick.
"""
import numpy as np


# Four temporal features drive two six-axis legs, the three-axis waist
# and the first four joints of the free arm. Each row spans 19 motors.
BODY_WEIGHTS = np.array([
    [-9, -2, -26, 0, -12, 2, 9, -2, -26, 0, -29, 2, -24, 0, -17, -33, 6, 0, 25],
    [14, 21, 42, 0, 8, -21, -14, 21, 42, 0, 36, -21, 44, 0, 20, 44, -10, 0, -15],
    [-3, -27, -10, 0, 5, 27, 3, -27, -10, 0, -1, 27, 2, 0, 11, 0, 0, 0, 0],
    [-20, 0, 0, 40, -20, 0, -20, 0, 0, 40, -20, 0, 0, 0, 0, 0, 0, 0, 0],
], dtype=np.int64)
BODY_RADIANS = [0.002] * 12 + [0.005] * 3 + [0.022] * 4

# Seven swing and feed features map to the seven racket-arm motors.
# One unit in the result below corresponds to 1/36 of a radian.
RACKET_WEIGHTS = np.array([
    [-46, -4, 12, 3, 9, 5, -6],
    [23, 3, -25, 29, -21, -6, -18],
    [26, 11, 16, -1, 19, -13, 12],
    [-32, -12, 16, 15, -3, -14, 16],
    [42, -4, 31, -20, 0, 25, -44],
    [-12, 4, 3, -1, 20, -32, -33],
    [16, -8, -14, 15, -4, -8, -4],
], dtype=np.int64)


def f(t, a, v, y, z, q, u):
    """Update the starting servo command a in place.

    t is elapsed seconds. v is incoming speed in m/s, and y and z are launch
    coordinates in metres. q and u are MuJoCo positions and velocities.
    """
    lane = y + 0.3
    height = z - 2.09 + (8.2 - 180 / v) / v
    # Extra speed leaves a high, fast shuttle closer to the top of the reach.
    # Hold the preparation briefly so the descending cork meets the strings
    # nearer the center. The correction is zero throughout the original band.
    delay = np.maximum(v - 10.6, 0) * height**3
    phase = (t - 0.093 - 0.055 * height - 0.023 * lane
             - 0.0667 * height * height - (3.62 + 13.33 / v) / v - delay)

    def ease(angle):
        return 0.5 - 0.5 * np.cos(np.clip(angle, 0, np.pi))

    recover = ease(4.8 * phase - 1.25)
    prepare = ease(9 * phase + 4.8)
    leg_drive = (prepare - 1.64 * ease(13.8 * phase + 2.75)
                 + 0.64 * ease(10 * phase - 0.22))
    ready = prepare - recover
    follow = ease(11 * phase - 0.42) - recover
    body = [ready, ease(9 * phase + 2.2) - recover, follow, 3 * leg_drive]
    a[:19] += body @ BODY_WEIGHTS * BODY_RADIANS

    # The same balance correction reaches both ankle pitch motors.
    # Keep q[5] as the raw base quaternion component used by the policy.
    a[4:11:6] += 0.65 * q[0] + 1.4 + 0.18 * u[0] + 0.28 * q[5]

    span = ready - follow
    strike = ease(24 * phase + 2.8) - recover
    arm = [ready, strike, follow, 3 * height * span, lane * span,
           3 * height * height * span, height * (ready - strike)]
    a[22:] += arm @ RACKET_WEIGHTS / 36

    # Reduce the shoulder windup at high contact points. The same smooth
    # preparation and strike curves fade the offset before the follow-through.
    if delay:
        a[22] += 4 * delay * (ready - strike)
