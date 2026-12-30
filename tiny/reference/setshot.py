"""Symmetric G1 set shot. All times are in seconds, joint targets in radians."""
import numpy as np

N = 18  # 500 Hz grip updates before the reset perturbation


def f(time, targets, ball_x, pose, velocity):
    # Apply the extra closing targets on the N negative ticks only.
    if time < 0:
        targets[23] += .01  # shoulder roll
        targets[28] += .01  # wrist yaw
    time -= .11

    def ramp(rate, start=0):
        phase = np.clip((time - start) * rate, 0, np.pi)
        return .5 - .5 * np.cos(phase)

    def pulse(up_rate, start, down_rate, stop):
        return ramp(up_rate, start) - ramp(down_rate, stop)

    # Bend both knees, drive upward, then absorb the return to the floor.
    drive = ramp(13.2, .513)
    phases = [
        ramp(7) - drive,
        drive - ramp(10, .78),
        pulse(26, .601, 22, .727),
        pulse(20.6, .674, 16.6, .798),
    ]
    hip, knee, ankle = phases @ np.array([
        [-370, 780, -410],
        [188, -39, -83],
        [-29, -287, -131],
        [-20, 88, 146],
    ]) / 1000
    balance = .1*(.13 - pose[0]) + .19*velocity[0] - .29*pose[5] + .04*velocity[4]
    ankle += np.clip(balance, -.24, .24) * np.clip(2*time - 1.44, 0, 1)
    targets[:12] += [hip, 0, 0, knee, ankle, 0] * 2

    # Stagger shoulder, elbow and wrist extension. Adjust shoulder yaw for
    # the measured initial ball position along the shooting direction.
    right = targets[22:]
    rates = [46.9, 19.4, 26.4, 63, 29.4, 42.4, 23.7]
    starts = np.array([.4917, .5354, .5655, .6084, .5903, .5854, .6056])
    aim = 27.5 * ball_x - 6.614
    right += ramp(rates, starts) * [-.873, -.115, aim, 1.013, -.929, 1.715, 1.219]
    follow = [-2.59, -.55, -.54, 1.55, -1.78, .1, 1.2]
    right += ramp(22.6, .687) * (follow - right)

    # Guide the ball through the lift, flick both wrists, hold and relax.
    lift = pulse(36, .484, 36, .563)
    guide = pulse(49, .502, 44, .619)
    right += [lift, guide] @ np.array([
        [0, -.163, .136, 0, .288, -.342, .136],
        [0, .111, -.065, 0, -.294, 0, .533],
    ])
    right[5] -= .923 * pulse(54, .625, 40, .704)
    right[6] += .175 * pulse(51, .675, 39, .73)
    rest = [-.24, -.28, 0, 1, 0, 0, -.18]
    right += ramp(4.3, 1.21) * (rest - right)
    targets[15:22] = right * [1, -1, -1, 1, -1, 1, -1]
