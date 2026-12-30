"""A readable expansion of all 460 HandReach coefficients.

Four sets of four rows encode bias, x, y and z response for one selected
finger. Each column targets one of the twenty normalized actuator channels,
ordered as in the unmodified HandReach-v3 environment. The home row encodes
the gravity-compensated starting command. No external files are required.
"""
import numpy as np

CODES = np.array([
    # Index
    [-34, -38, 42, 32, -2, 45, -22, -7, 44, -17, -15, -15, 0, -29, -2, -4, 41, 47, -21, -38],
    [-9, 7, 48, -4, 6, 1, -6, 4, 10, -6, 4, -4, 15, -2, 1, 6, 5, 2, -5, 5],
    [-3, 7, 3, 6, 4, 0, -6, 5, 2, -6, 5, -1, 6, -4, 2, -12, 7, 0, -30, -16],
    [-3, 18, -9, 4, -9, 0, -15, 12, -1, -15, 13, -9, 17, -6, 4, 3, 1, 7, 14, 8],
    # Middle
    [-6, -12, 28, -41, 3, -27, 21, 7, 11, -38, 3, -42, 1, -32, 3, -2, 37, 39, -40, -27],
    [-24, 0, 25, -1, 1, 38, -3, 1, 25, 0, -1, 0, 26, 0, -1, 4, 7, -7, -1, 5],
    [-12, -3, 13, 1, 0, 12, 13, -1, 13, 2, -1, 0, 13, 1, -1, -9, 7, 0, -7, -22],
    [-3, 6, 3, -4, 2, -6, 8, -13, 3, -4, 2, 1, 3, -3, 1, -2, 6, -11, 0, 19],
    # Ring
    [42, -15, -21, -37, -1, -41, -39, 3, -46, 22, 6, -42, -46, -31, 3, 6, 48, 45, -45, -8],
    [-17, 12, 18, -8, 6, 19, -8, 5, 0, -11, 7, 1, 12, -7, 3, 6, 3, 0, -2, 7],
    [-6, 16, 7, -12, 7, 9, -12, 6, 0, 4, 7, -1, 4, -10, 5, -5, 3, 2, -1, -34],
    [0, 11, 1, -8, 4, 2, -8, 4, 0, 6, -11, 0, 1, -7, 4, 0, 1, 1, 0, 22],
    # Little
    [-3, -39, 28, -20, -11, 9, -20, -8, 8, -17, -11, 45, -4, -13, 14, -5, 44, 44, -41, -19],
    [-21, 9, 23, -8, 8, 26, -8, 8, 25, -7, 6, -2, -27, -8, 6, 5, 3, 3, -3, 5],
    [-12, 6, 13, -6, 6, 15, -6, 6, 14, -6, 6, 1, 22, 9, 3, -8, 4, 1, -8, -24],
    [-9, 9, 9, -8, 7, 11, -7, 6, 10, -7, 6, -1, -23, 7, -11, -2, 2, 3, -2, 20],
    # Ring curvature, in order x*x, y*y, z*z, xy, xz, yz
    [-11, -3, 10, 0, -1, 11, 2, -1, 0, 3, -3, 0, 10, 2, -1, -3, -2, 0, 1, -4],
    [-6, -5, 5, 3, -3, 5, 3, -3, 0, 6, -5, 0, 3, 3, -1, 0, 1, 1, -1, 6],
    [-1, -2, 1, 0, -1, 1, 2, -2, 0, 2, -2, 0, -4, 1, -1, 1, 0, 0, 0, 4],
    [-15, -12, 12, 7, -4, 13, 6, -3, 0, 7, -5, 0, 20, 8, -3, -3, 0, 0, 0, -1],
    [-6, -7, 5, 4, -2, 5, 4, -2, 0, 4, -3, 0, 8, 5, -2, -1, -1, 0, 1, 1],
    [-4, -9, 3, 6, -5, 2, 5, -4, 0, 2, -4, 0, 4, 6, -4, -5, 0, 1, 0, -5],
    # Home
    [3, -30, 20, -28, -3, 1, -28, 0, 1, -25, -3, -35, -17, -23, -2, 0, -3, -4, 0, 0],
], dtype=np.int64)

# Use two divisions in this order. A single division by 138 rounds six
# wrist coefficients differently on the tested NumPy and Python versions.
WEIGHTS = CODES / 46
WEIGHTS[:, :2] /= 3
HOME = WEIGHTS[-1]


def f(t, x, b, g):
    """Return the next absolute motor command from a step index and goal.

    The stock runner also provides the current observation x and achieved
    fingertip positions b. This policy uses only the target g and time t.
    """
    # Each of the five fingertips contributes three consecutive xyz entries.
    # In a hold trial only the thumb starts above the threshold in y.
    selected = np.argmax(g[1::3] > 0.84)
    offset = (g[-3:] - (1.002, 0.868, 0.188)) * 70
    dx, dy, dz = offset
    if selected == 4:
        command = HOME
    else:
        first = 4 * selected
        command = [1, dx, dy, dz] @ WEIGHTS[first:first + 4]
        if selected == 2:
            quadratic = [dx * dx, dy * dy, dz * dz, dx * dy, dx * dz, dy * dz]
            command += quadratic @ WEIGHTS[16:22]

    blend = np.sin(np.minimum(t, 20) * 0.079) ** 2
    return HOME + (command.clip(-1, 1) - HOME) * blend
