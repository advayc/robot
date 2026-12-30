"""Drive a nail in Gymnasium Robotics AdroitHandHammer-v2.

Each call returns 26 normalized actions in the stock actuator order.
The environment converts them to its own actuator ranges. One action
lasts 10 ms, or five 2 ms physics steps.
"""

from math import tanh


def f(t, x):
    """Return one action for zero-based step t and observation vector x."""
    step = t
    observation = x

    def ramp(midpoint):
        # At the midpoint this phase has reached half its final amplitude.
        return 0.5 + 0.5 * tanh((step - midpoint) / 10)

    descend = ramp(10)
    close = ramp(35)
    lift = ramp(88)
    strike = ramp(121)
    recover = ramp(146)

    # The last four observations are the nail's world position and the
    # impact reading. Only the nail's height in metres affects the swing.
    nail_height = observation[-2]
    swing_height = 0.37 - 1.85 * nail_height

    # First rotate the arm around X and Y, then the two wrist joints.
    # Swing through the nail and reverse the wrist motion on recovery.
    arm_and_wrist = [
        0.17 + 0.28 * descend + (swing_height - 0.45) * lift
        + (0.12 - swing_height) * recover,
        0.04 * lift - 0.51 * strike + 0.39 * recover,
        0.5 - 1.5 * strike + 1.5 * recover,
        0.12 + 0.12 * descend - 0.19 * lift,
    ]

    # The index, middle and ring fingers share the same four commands.
    # The little finger has one extra joint at its base.
    finger = [
        0,
        1.25 * close + 0.5 * lift - 1,
        2 * close - 1,
        2 * close - 1,
    ]
    little_finger = [0.75 * close - 1] + finger

    # Oppose the fingers with the thumb and tighten the grasp as the
    # hammer rises. Keep the handle in the hand after striking.
    thumb = [
        0.44 * close,
        1.15 * close + 0.85 * lift - 1,
        -0.66 * close,
        0.62 * close,
        1 - 0.73 * close - 0.42 * lift,
    ]
    return arm_and_wrist + 3 * finger + little_finger + thumb
