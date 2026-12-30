"""Free-standing jump shot. The right palm shoots and the left palm guides.

Coordinates are in metres. X is the hoop distance. The launch grip center
after the disturbance is (x, y, z). Each invocation starts with the same
29 static hold targets, then adds the controller's current offsets.
"""

import numpy as np

N = 18  # Squeeze for 18 negative-time control ticks before the grip disturbance.

# Each row contains waist, left and right arm targets, then two arm pulses.
# Row 0 is the baseline. Row 1 adjusts the movement for the effective range.
WEIGHTS = np.array(
    [
        [
            489,
            -185,
            -229,
            -5812,
            695,
            -655,
            1425,
            942,
            1070,
            99,
            -5270,
            -861,
            -754,
            1852,
            -4187,
            807,
            -160,
            -205,
            -207,
            -505,
            587,
            -104,
            -994,
            -657,
            283,
            -664,
            -168,
            175,
            781,
            -627,
            230,
        ],
        [
            -304,
            116,
            540,
            245,
            231,
            -219,
            -174,
            30,
            274,
            -291,
            -129,
            -54,
            -322,
            554,
            -41,
            -701,
            -136,
            -10,
            -142,
            199,
            62,
            -166,
            -95,
            219,
            -19,
            100,
            268,
            95,
            -69,
            -118,
            93,
        ],
    ]
)
WINDUP_START_MS = np.array([450, 539, 509, 472, 544, 542])
FOLLOW_THROUGH = np.array(
    [
        -1.76,
        0.5,
        -0.12,
        0.55,
        -0.34,
        0.05,
        0.12,
        -2.49,
        -0.56,
        -0.03,
        1.56,
        -1.53,
        0.08,
        1.14,
    ]
)
REST = np.array([0, 0, 0, -0.22, 0.29, 0, 1, 0, 0, 0, -0.22, -0.29, 0, 1, 0, 0, 0])


def ease(angle):
    return 0.5 - 0.5 * np.cos(np.clip(angle, 0, np.pi))


def f(t, targets, X, x, y, z, pose, velocity):
    distance = X - 48 * x + 13 * y + 22 * z - 21.76035809
    extra = np.maximum(X - 2.1, 0)
    distance += extra * (2.329 - X) * (660 * z - 390 * x - 809.47)
    motion = [1, distance] @ WEIGHTS / 2150

    # Range extension, active only past the original 2.10 metre limit.
    if X > 2.1:
        adjustment = np.array(
            [
                -1,
                -22,
                -11,
                -2,
                0,
                47,
                4,
                6,
                2,
                0,
                -10,
                33,
                5,
                4,
                -15,
                -7,
                0,
                -14,
                -20,
                -2,
                20,
                7,
                3,
                0,
                8,
                25,
                -10,
                -23,
                -1,
                -43,
                1,
            ]
        )
        motion += extra * adjustment / 490

    drive = ease((t - 0.47) * np.pi / 0.192)
    bend = ease(8 * t - 0.15) - drive
    extend = drive - ease(11 * t - 7.63)
    targets[:12] += [
        -0.205 * bend + 0.13 * extend,
        0,
        0,
        0.423 * bend - 0.22 * extend,
        -0.218 * bend + 0.01 * extend,
        0,
    ] * 2
    targets[12:15] += extend * motion[:3]

    # Start shoulders, elbows and wrists at different times on each side.
    arms = targets[15:]
    phase = (1000 * t - WINDUP_START_MS) * np.pi / ([131, 53, 105] * 2)
    arms += np.repeat(ease(phase), [3, 1, 3] * 2) * (motion[3:17] - arms)
    arms += (ease((t - 0.4) * 23) - ease((t - 0.534) * 36)) * motion[17:]

    # Peel off the guide hand before snapping the shooting wrist forward.
    finish = ease((t - np.array([0.571, 0.601])) * 15)
    arms += np.repeat(finish, 7) * (FOLLOW_THROUGH - arms)
    targets[12:] += ease((t - 1.025) * 6) * (REST - targets[12:])

    # Adjust ankle pitch once the feet land.
    balance = 0.65 * (pose[0] + 0.006) + 0.18 * velocity[0] + 0.28 * pose[5]
    targets[4:11:6] += np.clip(balance, -0.16, 0.16) * np.clip((t - 0.713) * 9, 0, 1)
    if t < 0.014:
        targets[17::7] += [-0.033, 0.024]
