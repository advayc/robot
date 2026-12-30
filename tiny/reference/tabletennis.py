"""Table tennis forehand, expanded directly from all 58 packed integers."""
import numpy as np

# Twelve leg joints, the waist and the first non-racket shoulder motor.
BODY_WEIGHTS = np.array([3, -2, 2, -5, 2, 3, 4, -2, 0, -9, 6, 3, 36, 6, -2, 28], dtype=np.int64)

# Six rows drive the seven racket-arm motors. The features are a bias,
# swing phase, lane, lane squared, speed offset and speed offset squared.
ARM_WEIGHTS = np.array([
    [-22, 4, -26, 20, 25, 5, -5],
    [-48, -18, 11, 27, -5, 14, 3],
    [9, 22, 27, -12, -22, -5, -27],
    [-4, -2, 1, 10, -3, 2, 1],
    [9, -4, 2, -2, -8, 4, 6],
    [9, 10, 0, 1, 8, -5, 0],
], dtype=np.int64)


def f(t, a, v, y):
    """Update the starting G1 servo command in place.

    t is elapsed seconds, v is initial closing speed in m/s, and y is the
    ball's initial lateral position in metres.
    """
    phase = 7.5 * t - 26 / v

    def wave(angle):
        return np.sin(np.clip(angle, -1.6, 1.6))

    envelope = (wave(phase + 2.6) - wave(0.8 * phase - 3)) / 200
    swing = wave(phase)
    lane = (10 * y + 4.8) * (1 - 0.8 * swing * swing)
    speed = v - 5.4

    a[:16] += envelope * swing * BODY_WEIGHTS / 2
    features = [1, swing, lane, lane * lane, speed, speed * speed]
    a[22:] += features @ ARM_WEIGHTS * envelope
