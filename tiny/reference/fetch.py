"""Fetch's action space clips each coordinate to the range from -1 to 1."""


def f(step, observation, achieved, goal):
    # Approach over the cube. Lower onto it, close, then lift toward the target.
    displacement = observation[6:9] if step <= 15 else goal - achieved
    lift = 2 if step < 7 or 15 < step < 20 else 0
    movement = 20 * displacement + (0, 0, lift)
    # The film substitutes a ramp with precisely this sign after Gymnasium clips it.
    grip = 1 if step < 12 else -1
    return [*movement, grip]
