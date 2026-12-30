"""Start the duck before the foam ball arrives. Use launch observations only."""
from math import cos, pi


def f(time, targets, distance, speed, lateral, lateral_speed):
    def pulse(phase):
        return cos(min(pi/2, abs(phase)))**2

    arrival = distance * (1 + .022*distance) / speed
    phase = 3 * (time - arrival + .035)
    knees = pulse(phase)
    trunk = pulse(phase - .16)
    targets[:12] += [-.94*knees, 0, 0, 1.66*knees, -.72*knees, 0] * 2
    targets[13:15] += [2*trunk*(lateral + distance*lateral_speed/speed), .45*trunk]
    targets[15:19] += [-.51*trunk, .15*trunk, 0, -.42*trunk]
    targets[22:26] += [-.51*trunk, -.15*trunk, 0, -.42*trunk]
